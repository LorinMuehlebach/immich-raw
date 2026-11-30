import { describe, expect, it } from 'vitest';
import { mergeTracks, parseTime, parseTrack, trackFormat } from './tracks.ts';

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="46.5" lon="7.5"><time>2024-06-01T08:00:00Z</time><name>Start &amp; go</name></wpt>
  <trk><trkseg>
    <trkpt lat="46.51" lon="7.51"><ele>1200.5</ele><time>2024-06-01T08:01:00Z</time></trkpt>
    <trkpt lat='46.52' lon='7.52'><time>2024-06-01T08:02:00.500Z</time></trkpt>
    <trkpt lat="46.53" lon="7.53"></trkpt>
    <trkpt lat="0" lon="0"><time>2024-06-01T08:03:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

const KML = `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
  <Placemark><gx:Track>
    <when>2024-06-01T10:00:00Z</when><when>2024-06-01T10:00:10+02:00</when>
    <gx:coord>8.5 47.3 410</gx:coord><gx:coord>8.6 47.4 420</gx:coord>
  </gx:Track></Placemark>
  <Placemark><TimeStamp><when>2024-06-01T12:00:00Z</when></TimeStamp><Point><coordinates>9.1,48.2,300</coordinates></Point></Placemark>
  <Placemark><Point><coordinates>1,1</coordinates></Point></Placemark>
</Document></kml>`;

const TCX = `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity><Lap><Track>
  <Trackpoint><Time>2024-06-01T09:00:00Z</Time><Position><LatitudeDegrees>45.1</LatitudeDegrees><LongitudeDegrees>6.1</LongitudeDegrees></Position><AltitudeMeters>800</AltitudeMeters></Trackpoint>
  <Trackpoint><Time>2024-06-01T09:00:05Z</Time><HeartRateBpm><Value>120</Value></HeartRateBpm></Trackpoint>
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;

describe('track files', () => {
  it('reads GPX tracks and waypoints with a time', () => {
    const t = parseTrack('walk.gpx', GPX);
    expect(t.points).toEqual([
      { t: Date.parse('2024-06-01T08:00:00Z'), lat: 46.5, lon: 7.5 },
      { t: Date.parse('2024-06-01T08:01:00Z'), lat: 46.51, lon: 7.51, ele: 1200.5 },
      { t: Date.parse('2024-06-01T08:02:00.500Z'), lat: 46.52, lon: 7.52 },
    ]);
  });

  it("reads KML gx:Track and time-stamped placemarks (Google's location history)", () => {
    const t = parseTrack('history.kml', KML);
    expect(t.points.map((p) => [new Date(p.t).toISOString(), p.lat, p.lon, p.ele])).toEqual([
      ['2024-06-01T08:00:10.000Z', 47.4, 8.6, 420],
      ['2024-06-01T10:00:00.000Z', 47.3, 8.5, 410],
      ['2024-06-01T12:00:00.000Z', 48.2, 9.1, 300],
    ]);
  });

  it('reads TCX track points with a position', () => {
    expect(parseTrack('ride.tcx', TCX).points).toEqual([{ t: Date.parse('2024-06-01T09:00:00Z'), lat: 45.1, lon: 6.1, ele: 800 }]);
  });

  it('knows the format by its content first', () => {
    expect(trackFormat('x.txt', GPX)).toBe('gpx');
    expect(trackFormat('x.gpx', KML)).toBe('kml');
    expect(trackFormat('x.tcx', '<?xml?>')).toBe('tcx');
    expect(trackFormat('x.json', '{}')).toBeNull();
  });

  it('says why a file is no use', () => {
    expect(() => parseTrack('x.json', '{}')).toThrow('x.json is not a GPX, KML or TCX file.');
    expect(() => parseTrack('empty.gpx', '<gpx></gpx>')).toThrow('empty.gpx has no points with a time and a position.');
  });

  it('reads times without a zone as UTC', () => {
    expect(parseTime('2024-06-01T08:00:00')).toBe(Date.parse('2024-06-01T08:00:00Z'));
    expect(parseTime('2024-06-01T08:00:00+0200')).toBe(Date.parse('2024-06-01T06:00:00Z'));
    expect(parseTime('yesterday')).toBeNull();
  });

  it('merges tracks in time order without duplicate times', () => {
    const a = parseTrack('a.gpx', GPX);
    const merged = mergeTracks([a, parseTrack('b.tcx', TCX), a]);
    expect(merged.map((p) => p.t)).toEqual([...new Set(merged.map((p) => p.t))].sort((x, y) => x - y));
    expect(merged).toHaveLength(4);
  });
});
