// Read-only audit: no models are attached to the connection and no indexes are created.
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const { TourDeparture } = require('../dist/models/tourDeparture.model');
const { Tour } = require('../dist/models/tour.model');
const { validateDepartureOffer, travelDay } = require('../dist/services/departure/departure-offer.validation');
const { validateDepartureForBooking } = require('../dist/services/departure/departure.validation');

(async () => {
  let connection;
  try {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL missing');
    connection = await mongoose.createConnection(process.env.DATABASE_URL, {
      autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 15000,
    }).asPromise();
    const projection = { _id: 0, departureId: 1, tourId: 1, departureDate: 1, returnDate: 1,
      bookingDeadline: 1, status: 1, totalSeats: 1, seatsAvailable: 1, priceAdult: 1,
      singleOccupancy: 1, depositType: 1, depositValue: 1, depositAppliesTo: 1 };
    const now = new Date();
    console.log(JSON.stringify({ auditDayInIndia: travelDay(now), readOnly: true }));
    for (const scope of ['master', 'customise']) {
      const collection = scope === 'master' ? TourDeparture.collection.collectionName : 'customiseTourDepartures';
      const tours = await connection.db.collection(scope === 'master' ? Tour.collection.collectionName : 'customiseTours')
        .find({}, { projection: { _id: 0, tourId: 1, tourType: 1, durationDn: 1 } }).toArray();
      const byId = new Map(tours.map(tour => [tour.tourId, tour]));
      const records = await connection.db.collection(collection).find({}, { projection }).sort({ departureId: 1 }).toArray();
      console.log(JSON.stringify({ scope, total: records.length, records: records.map(departure => ({
        ...departure, tourType: byId.get(departure.tourId)?.tourType, durationDn: byId.get(departure.tourId)?.durationDn,
        validationErrors: validateDepartureOffer(departure, byId.get(departure.tourId)?.durationDn, now, true),
        bookingErrors: validateDepartureForBooking(departure, 1, now, byId.get(departure.tourId)?.durationDn, true,
          { enforceSeatLimit: scope !== 'customise', enforceBookingDeadline: scope !== 'customise' }).errors,
        publicBookingErrors: validateDepartureForBooking(departure, 1, now, byId.get(departure.tourId)?.durationDn, true).errors,
      })) }));
    }
  } catch (error) {
    console.error(JSON.stringify({ error: error.name, code: error.code || null }));
    process.exitCode = 1;
  } finally {
    if (connection) await connection.close();
  }
})();
