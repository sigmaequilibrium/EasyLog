/** What the free address services answer for places in different states, and the address that the logbook gets. */
export const STATE_ANSWERS = [
  {
    host: 'geocode.arcgis.com',
    answer: { address: { Address: '5 Smith St', Neighborhood: 'Parramatta', Region: 'New South Wales' } },
    address: '5 Smith St, Parramatta NSW'
  },
  {
    host: 'photon.komoot.io',
    answer: { features: [{ properties: { housenumber: '5', street: 'Smith St', district: 'Newtown', state: 'New South Wales' } }] },
    address: '5 Smith St, Newtown NSW'
  },
  {
    host: 'nominatim.openstreetmap.org',
    answer: { address: { house_number: '5', road: 'Smith St', suburb: 'Toowong', state: 'Queensland' } },
    address: '5 Smith St, Toowong QLD'
  },
  {
    host: 'api.bigdatacloud.net',
    answer: { locality: 'Fremantle', principalSubdivision: 'Western Australia' },
    address: 'Fremantle, WA'
  }
];
