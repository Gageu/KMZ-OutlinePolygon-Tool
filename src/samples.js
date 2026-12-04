/**
 * Built-in synthetic sample KML datasets so users can explore the tool immediately
 * without uploading a file. Every sample stays 100% local in memory.
 */

export const SAMPLES = [
  {
    id: 'substation',
    label: 'L-Shaped Substation & Access Road',
    fileName: 'Sample_Substation_Site.kml',
    description:
      'An L-shaped substation yard with internal bus lines, an access road, reference pins (Points), and a hidden CAD folder.',
    kmlText: `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Sample Substation Project</name>
    <Folder>
      <name>Site Infrastructure Lines</name>
      <Placemark>
        <name>Main Substation Yard Perimeter</name>
        <LineString>
          <coordinates>
            -105.04200,39.74120,0
            -105.03980,39.74120,0
            -105.03980,39.74290,0
            -105.04200,39.74290,0
            -105.04200,39.74120,0
          </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>Transformer Bay Grid</name>
        <MultiGeometry>
          <LineString>
            <coordinates>-105.04160,39.74150,0 -105.04020,39.74150,0</coordinates>
          </LineString>
          <LineString>
            <coordinates>-105.04160,39.74205,0 -105.04020,39.74205,0</coordinates>
          </LineString>
          <LineString>
            <coordinates>-105.04160,39.74255,0 -105.04020,39.74255,0</coordinates>
          </LineString>
          <LineString>
            <coordinates>-105.04090,39.74140,0 -105.04090,39.74270,0</coordinates>
          </LineString>
        </MultiGeometry>
      </Placemark>
      <Placemark>
        <name>North Wing Switchgear Line</name>
        <LineString>
          <coordinates>
            -105.04200,39.74290,0
            -105.04200,39.74450,0
            -105.04115,39.74450,0
            -105.04115,39.74290,0
          </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>East Access Road Corridor</name>
        <LineString>
          <coordinates>
            -105.03980,39.74145,0
            -105.03760,39.74145,0
            -105.03690,39.74185,0
          </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>East Access Road South Edge</name>
        <LineString>
          <coordinates>
            -105.03980,39.74125,0
            -105.03750,39.74125,0
            -105.03678,39.74168,0
          </coordinates>
        </LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Survey Reference Pins</name>
      <Placemark>
        <name>Benchmark BM-101</name>
        <Point><coordinates>-105.04190,39.74130,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>Offsite Staging Reference</name>
        <Point><coordinates>-105.03620,39.74410,0</coordinates></Point>
      </Placemark>
    </Folder>
    <Folder>
      <name>Hidden Preliminary Draft</name>
      <visibility>0</visibility>
      <Placemark>
        <name>Old Rejected Alignment</name>
        <LineString>
          <coordinates>-105.04500,39.73950,0 -105.04300,39.74050,0</coordinates>
        </LineString>
      </Placemark>
    </Folder>
  </Document>
</kml>`,
  },
  {
    id: 'corridor',
    label: 'Winding Pipeline Corridor',
    fileName: 'Sample_Pipeline_Corridor.kml',
    description:
      'A winding S-curve utility corridor with parallel right-of-way lines where Tight Fit saves 40%+ area over a convex hull.',
    kmlText: `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Pipeline Corridor ROW</name>
    <Folder>
      <name>Centerline &amp; ROW</name>
      <Placemark>
        <name>Pipeline Centerline</name>
        <LineString>
          <coordinates>
            -97.76200,30.25100,0
            -97.75950,30.25280,0
            -97.75680,30.25410,0
            -97.75450,30.25350,0
            -97.75250,30.25140,0
            -97.75010,30.25040,0
            -97.74750,30.25120,0
            -97.74530,30.25300,0
          </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>North ROW Boundary</name>
        <LineString>
          <coordinates>
            -97.76215,30.25132,0
            -97.75965,30.25312,0
            -97.75685,30.25445,0
            -97.75425,30.25380,0
            -97.75225,30.25170,0
            -97.75005,30.25075,0
            -97.74765,30.25152,0
            -97.74548,30.25330,0
          </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>South ROW Boundary</name>
        <LineString>
          <coordinates>
            -97.76185,30.25068,0
            -97.75935,30.25248,0
            -97.75675,30.25375,0
            -97.75475,30.25320,0
            -97.75275,30.25110,0
            -97.75015,30.25005,0
            -97.74735,30.25088,0
            -97.74512,30.25270,0
          </coordinates>
        </LineString>
      </Placemark>
    </Folder>
  </Document>
</kml>`,
  },
  {
    id: 'multiparcelsolar',
    label: 'Multi-Parcel Solar Site',
    fileName: 'Sample_MultiParcel_Solar.kml',
    description:
      'Two nearby solar tracker blocks bridged into a single continuous bounding polygon.',
    kmlText: `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Multi-Parcel Solar Site</name>
    <Folder>
      <name>West Array Block</name>
      <Placemark>
        <name>West Tracker Rows</name>
        <MultiGeometry>
          <LineString><coordinates>-121.30500,44.05100,0 -121.30250,44.05100,0</coordinates></LineString>
          <LineString><coordinates>-121.30500,44.05135,0 -121.30250,44.05135,0</coordinates></LineString>
          <LineString><coordinates>-121.30500,44.05170,0 -121.30250,44.05170,0</coordinates></LineString>
          <LineString><coordinates>-121.30500,44.05205,0 -121.30250,44.05205,0</coordinates></LineString>
          <LineString><coordinates>-121.30500,44.05240,0 -121.30250,44.05240,0</coordinates></LineString>
        </MultiGeometry>
      </Placemark>
    </Folder>
    <Folder>
      <name>East Array Block</name>
      <Placemark>
        <name>East Tracker Rows</name>
        <MultiGeometry>
          <LineString><coordinates>-121.30100,44.05210,0 -121.29860,44.05210,0</coordinates></LineString>
          <LineString><coordinates>-121.30100,44.05245,0 -121.29860,44.05245,0</coordinates></LineString>
          <LineString><coordinates>-121.30100,44.05280,0 -121.29860,44.05280,0</coordinates></LineString>
          <LineString><coordinates>-121.30100,44.05315,0 -121.29860,44.05315,0</coordinates></LineString>
        </MultiGeometry>
      </Placemark>
    </Folder>
  </Document>
</kml>`,
  },
];
