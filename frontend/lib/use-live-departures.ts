"use client";

import { useEffect, useMemo, useState } from "react";
import { listPublicTourDepartures, type PublicTourDeparture } from "./home-travel";
import { getTravelDay, getVisibleTourDepartures } from "./tour-departures";

// Refresh open pages on return, periodically, and exactly when India's day changes.
export function subscribeToDepartureRefresh(refresh: () => void) {
  let midnightTimer: ReturnType<typeof setTimeout>;
  const visibleRefresh = () => {
    if (document.visibilityState === "visible") refresh();
  };
  const scheduleMidnight = () => {
    const nextDay = Date.parse(`${getTravelDay(new Date())}T00:00:00+05:30`) + 86400000;
    midnightTimer = setTimeout(() => {
      refresh();
      scheduleMidnight();
    }, Math.max(1, nextDay - Date.now()));
  };
  const interval = setInterval(visibleRefresh, 60000);
  window.addEventListener("focus", visibleRefresh);
  document.addEventListener("visibilitychange", visibleRefresh);
  scheduleMidnight();
  refresh();
  return () => {
    clearInterval(interval);
    clearTimeout(midnightTimer);
    window.removeEventListener("focus", visibleRefresh);
    document.removeEventListener("visibilitychange", visibleRefresh);
  };
}

export function useLiveDepartures(initialDepartures: PublicTourDeparture[] = [], tourId?: string) {
  const [departures, setDepartures] = useState(() => getVisibleTourDepartures(initialDepartures));

  useEffect(() => {
    let active = true;
    let loading = false;
    const stop = subscribeToDepartureRefresh(() => {
      // Drop yesterday's departures before waiting for the network.
      setDepartures(current => getVisibleTourDepartures(current));
      if (loading) return;
      loading = true;
      void listPublicTourDepartures(tourId).then(response => {
        if (active) setDepartures(response.data.departures);
      }).catch(() => {
        if (active) setDepartures([]);
      }).finally(() => { loading = false; });
    });
    return () => { active = false; stop(); };
  }, [tourId]);

  const visibleDepartures = useMemo(() => getVisibleTourDepartures(departures), [departures]);
  return [visibleDepartures, setDepartures] as const;
}
