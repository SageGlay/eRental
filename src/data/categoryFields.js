// Extra questions asked per category. Answers are stored in listings.details (jsonb),
// so adding or changing a field here needs no database change.
const yesNo = ['Yes', 'No']

export const categoryFields = {
  'vehicles-transportation': [
    { key: 'vehicleType', label: 'Vehicle type', options: ['Motorcycle', 'Car', 'Van', 'Truck', 'Bicycle', 'Other'] },
    { key: 'makeModel', label: 'Make and model' },
    { key: 'year', label: 'Year', type: 'number' },
    { key: 'withDriver', label: 'Driver included', options: yesNo },
  ],
  'residential-properties': [
    { key: 'propertyType', label: 'Property type', options: ['Room', 'Apartment', 'House', 'Boarding house or dorm', 'Other'] },
    { key: 'floorArea', label: 'Floor area (sq m)', type: 'number', step: 'any' },
    { key: 'bedrooms', label: 'Bedrooms', type: 'number' },
    { key: 'bathrooms', label: 'Bathrooms', type: 'number' },
    { key: 'furnished', label: 'Furnished', options: ['Yes', 'Partly', 'No'] },
    { key: 'maximumOccupants', label: 'Maximum occupants', type: 'number' },
    { key: 'parking', label: 'Parking available', options: yesNo },
    { key: 'internet', label: 'Internet available', options: yesNo },
    { key: 'water', label: 'Water available', options: yesNo },
    { key: 'electricity', label: 'Electricity arrangement' },
    { key: 'laundry', label: 'Laundry facilities', options: yesNo },
    { key: 'cooling', label: 'Air conditioning or ventilation' },
    { key: 'kitchen', label: 'Kitchen access', options: yesNo },
    { key: 'pets', label: 'Pet policy' },
    { key: 'smoking', label: 'Smoking policy' },
    { key: 'occupancyConditions', label: 'Other occupancy conditions' },
  ],
  'commercial-properties': [
    { key: 'spaceType', label: 'Space type', options: ['Office', 'Shop or stall', 'Warehouse', 'Event venue', 'Other'] },
    { key: 'floorArea', label: 'Floor area (sq m)', type: 'number', step: 'any' },
    { key: 'floorLevel', label: 'Floor level' },
    { key: 'parking', label: 'Parking available', options: yesNo },
    { key: 'intendedUse', label: 'Intended business use' },
    { key: 'furnishings', label: 'Existing furnishings' },
    { key: 'utilities', label: 'Electricity and water arrangements' },
    { key: 'restroom', label: 'Restroom available', options: yesNo },
    { key: 'loadingAccess', label: 'Loading or delivery access' },
    { key: 'operatingHours', label: 'Operating-hour conditions' },
    { key: 'signage', label: 'Signage conditions' },
    { key: 'useRestrictions', label: 'Other property restrictions' },
  ],
  'land-lots': [
    { key: 'lotArea', label: 'Lot area (sq m)', type: 'number', step: 'any' },
    { key: 'intendedUse', label: 'Suitable for' },
    { key: 'roadAccess', label: 'Road access' },
    { key: 'utilities', label: 'Available utilities' },
    { key: 'fencing', label: 'Fenced', options: yesNo },
    { key: 'parking', label: 'Parking available', options: yesNo },
    { key: 'siteAccess', label: 'Access conditions' },
    { key: 'useRestrictions', label: 'Other property restrictions' },
  ],
  'tools-machinery-equipment': [
    { key: 'equipmentType', label: 'Equipment type' },
    { key: 'brandModel', label: 'Brand and model' },
    { key: 'operatorIncluded', label: 'Operator included', options: yesNo },
  ],
  'electronics-gadgets': [
    { key: 'itemType', label: 'Item type' },
    { key: 'brandModel', label: 'Brand and model' },
    { key: 'accessories', label: 'Included accessories' },
  ],
  'events-parties-recreation': [
    { key: 'itemType', label: 'Item type' },
    { key: 'quantity', label: 'Quantity available', type: 'number' },
    { key: 'setupIncluded', label: 'Setup included', options: yesNo },
  ],
  'furniture-household': [
    { key: 'itemType', label: 'Item type' },
    { key: 'quantity', label: 'Quantity available', type: 'number' },
  ],
  'clothing-special-occasion': [
    { key: 'itemType', label: 'Item type' },
    { key: 'size', label: 'Size' },
    { key: 'occasion', label: 'Suitable occasion' },
  ],
  other: [],
}

export const fieldsFor = (slug) => categoryFields[slug] ?? []
