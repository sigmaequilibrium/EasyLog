export interface DataSharingEntry {
  title: string;
  text: string;
  hosts: string[];
}

/**
 * What leaves the device, when, and to whom. The user sees this list in the settings, on the page that the
 * version number at the bottom of the app opens.
 * Keep it true: a new outside service belongs in here, and tests/unit/dataSharing.test.ts
 * fails when the source code names an address that no entry lists.
 */
export const DATA_SHARING: DataSharingEntry[] = [
  {
    title: 'Street addresses',
    text: "The app sends coordinates to Esri to get a street address. It does this when you open the form for a GPS trip, and during and after the trip. It also does it when you look up a place, and at start-up for trips that have no address yet. If Esri has no answer, it asks OpenStreetMap, Photon and BigDataCloud, also through the app's own server. The Android app first asks the phone's address service, which is normally Google's.",
    hosts: ['geocode.arcgis.com', 'nominatim.openstreetmap.org', 'photon.komoot.io', 'api.bigdatacloud.net']
  },
  {
    title: 'Address search',
    text: "Text you type into an address search goes to OpenStreetMap, normally through the app's own server.",
    hosts: ['nominatim.openstreetmap.org']
  },
  {
    title: 'Maps',
    text: "Opening a trip's map loads map pictures of that area. They come from OpenStreetMap, Esri (satellite) or CARTO (dark).",
    hosts: ['tile.openstreetmap.org', 'server.arcgisonline.com', 'basemaps.cartocdn.com']
  },
  {
    title: 'Routes',
    text: 'If a trip has no recorded route, opening its map sends the start and end coordinates to the OSRM route service.',
    hosts: ['router.project-osrm.org']
  },
  {
    title: 'Position without GPS',
    text: 'If your device gives no position, ipapi.co estimates one from your internet address.',
    hosts: ['ipapi.co']
  },
  {
    title: 'Odometer photos',
    text: "When the app reads an odometer photo, it sends the photo to its own server. The server passes it to Google's Gemini API. A photo you only attach in the trip editor is not sent.",
    hosts: ['generativelanguage.googleapis.com']
  },
  {
    title: 'Work or Personal suggestions',
    text: "The app asks for a suggestion when you end a GPS trip, open a trip's map or tap Predict Tags. It sends the trip's addresses, distance, time, car and notes to its own server. It also sends your last 10 trips: addresses, type, client names and notes. The server passes all of this to Google's Gemini API.",
    hosts: ['generativelanguage.googleapis.com']
  },
  {
    title: 'Font',
    text: 'The app loads its font from Google Fonts.',
    hosts: ['fonts.googleapis.com', 'fonts.gstatic.com']
  }
];
