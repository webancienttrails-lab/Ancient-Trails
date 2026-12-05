import { Router } from "express";

import {
  listTourItineraries,
  listPublicTourDepartures,
  listTours,
} from "../controllers/tour.controller";

const router = Router();

router.get("/departures", listPublicTourDepartures);
router.get("/itineraries", listTourItineraries);
router.get("/", listTours);

export default router;
