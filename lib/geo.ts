// Geocoding + haversine distance.
//
// Strategy:
// - Built-in lookup for ~80 major US metros — covers most trial sites with zero
//   network traffic.
// - Fallback to Nominatim (OpenStreetMap) for unknowns. Rate limited to 1
//   request per second per their TOS, with a User-Agent header. Results are
//   cached in a module-level Map across requests within a single Node process.

export interface LatLng {
  lat: number;
  lng: number;
}

// Major US metros + a few common international cities. Hand-picked for
// coverage of US clinical-trial site cities. Format: lowercased "city, state".
const KNOWN_CITIES: Record<string, LatLng> = {
  // California
  "los angeles, california": { lat: 34.0522, lng: -118.2437 },
  "san francisco, california": { lat: 37.7749, lng: -122.4194 },
  "san diego, california": { lat: 32.7157, lng: -117.1611 },
  "san jose, california": { lat: 37.3382, lng: -121.8863 },
  "sacramento, california": { lat: 38.5816, lng: -121.4944 },
  "fresno, california": { lat: 36.7378, lng: -119.7871 },
  "santa monica, california": { lat: 34.0195, lng: -118.4912 },
  "beverly hills, california": { lat: 34.0736, lng: -118.4004 },
  "duarte, california": { lat: 34.1395, lng: -117.9773 },
  "irvine, california": { lat: 33.6846, lng: -117.8265 },
  "orange, california": { lat: 33.7879, lng: -117.8531 },
  "anaheim, california": { lat: 33.8366, lng: -117.9143 },
  "fullerton, california": { lat: 33.8704, lng: -117.9242 },
  "glendale, california": { lat: 34.1425, lng: -118.2551 },
  "stanford, california": { lat: 37.4275, lng: -122.1697 },
  "palo alto, california": { lat: 37.4419, lng: -122.143 },
  "la jolla, california": { lat: 32.8328, lng: -117.2713 },
  "antioch, california": { lat: 38.0049, lng: -121.8058 },
  "cerritos, california": { lat: 33.8583, lng: -118.0648 },
  "fountain valley, california": { lat: 33.7092, lng: -117.9536 },
  "auburn, california": { lat: 38.8966, lng: -121.0769 },
  "arroyo grande, california": { lat: 35.1186, lng: -120.5907 },
  "carmichael, california": { lat: 38.6171, lng: -121.3286 },

  // New York
  "new york, new york": { lat: 40.7128, lng: -74.006 },
  "brooklyn, new york": { lat: 40.6782, lng: -73.9442 },
  "buffalo, new york": { lat: 42.8864, lng: -78.8784 },
  "rochester, new york": { lat: 43.1566, lng: -77.6088 },
  "hackensack, new jersey": { lat: 40.8859, lng: -74.0435 },

  // Massachusetts
  "boston, massachusetts": { lat: 42.3601, lng: -71.0589 },
  "cambridge, massachusetts": { lat: 42.3736, lng: -71.1097 },

  // Illinois
  "chicago, illinois": { lat: 41.8781, lng: -87.6298 },
  "shiloh, illinois": { lat: 38.5589, lng: -89.9081 },

  // Texas
  "houston, texas": { lat: 29.7604, lng: -95.3698 },
  "dallas, texas": { lat: 32.7767, lng: -96.797 },
  "austin, texas": { lat: 30.2672, lng: -97.7431 },
  "san antonio, texas": { lat: 29.4241, lng: -98.4936 },

  // Florida
  "miami, florida": { lat: 25.7617, lng: -80.1918 },
  "tampa, florida": { lat: 27.9506, lng: -82.4572 },
  "orlando, florida": { lat: 28.5383, lng: -81.3792 },
  "gainesville, florida": { lat: 29.6516, lng: -82.3248 },
  "celebration, florida": { lat: 28.3105, lng: -81.5396 },

  // Pacific Northwest
  "seattle, washington": { lat: 47.6062, lng: -122.3321 },
  "portland, oregon": { lat: 45.5152, lng: -122.6784 },

  // Mountain West
  "denver, colorado": { lat: 39.7392, lng: -104.9903 },
  "aurora, colorado": { lat: 39.7294, lng: -104.8319 },
  "salt lake city, utah": { lat: 40.7608, lng: -111.891 },
  "las vegas, nevada": { lat: 36.1699, lng: -115.1398 },
  "phoenix, arizona": { lat: 33.4484, lng: -112.074 },
  "tucson, arizona": { lat: 32.2226, lng: -110.9747 },
  "goodyear, arizona": { lat: 33.4353, lng: -112.3576 },
  "gilbert, arizona": { lat: 33.3528, lng: -111.789 },

  // Midwest
  "minneapolis, minnesota": { lat: 44.9778, lng: -93.265 },
  "st louis, missouri": { lat: 38.627, lng: -90.1994 },
  "city of saint peters, missouri": { lat: 38.7942, lng: -90.6271 },
  "kansas city, missouri": { lat: 39.0997, lng: -94.5786 },
  "indianapolis, indiana": { lat: 39.7684, lng: -86.1581 },
  "detroit, michigan": { lat: 42.3314, lng: -83.0458 },
  "ann arbor, michigan": { lat: 42.2808, lng: -83.7430 },
  "cleveland, ohio": { lat: 41.4993, lng: -81.6944 },
  "columbus, ohio": { lat: 39.9612, lng: -82.9988 },
  "cincinnati, ohio": { lat: 39.1031, lng: -84.512 },
  "milwaukee, wisconsin": { lat: 43.0389, lng: -87.9065 },
  "madison, wisconsin": { lat: 43.0731, lng: -89.4012 },

  // South / Southeast
  "atlanta, georgia": { lat: 33.749, lng: -84.388 },
  "nashville, tennessee": { lat: 36.1627, lng: -86.7816 },
  "memphis, tennessee": { lat: 35.1495, lng: -90.049 },
  "birmingham, alabama": { lat: 33.5186, lng: -86.8104 },
  "mobile, alabama": { lat: 30.6954, lng: -88.0399 },
  "daphne, alabama": { lat: 30.6035, lng: -87.9036 },
  "foley, alabama": { lat: 30.4063, lng: -87.6836 },
  "new orleans, louisiana": { lat: 29.9511, lng: -90.0715 },
  "baton rouge, louisiana": { lat: 30.4515, lng: -91.1871 },
  "jackson, mississippi": { lat: 32.2988, lng: -90.1848 },
  "little rock, arkansas": { lat: 34.7465, lng: -92.2896 },
  "jonesboro, arkansas": { lat: 35.8423, lng: -90.7043 },

  // Mid-Atlantic
  "philadelphia, pennsylvania": { lat: 39.9526, lng: -75.1652 },
  "pittsburgh, pennsylvania": { lat: 40.4406, lng: -79.9959 },
  "baltimore, maryland": { lat: 39.2904, lng: -76.6122 },
  "bethesda, maryland": { lat: 38.9847, lng: -77.0947 },
  "washington d.c., district of columbia": { lat: 38.9072, lng: -77.0369 },
  "washington, district of columbia": { lat: 38.9072, lng: -77.0369 },

  // Carolinas
  "charlotte, north carolina": { lat: 35.2271, lng: -80.8431 },
  "raleigh, north carolina": { lat: 35.7796, lng: -78.6382 },
  "durham, north carolina": { lat: 35.994, lng: -78.8986 },
  "chapel hill, north carolina": { lat: 35.9132, lng: -79.0558 },
  "charleston, south carolina": { lat: 32.7765, lng: -79.9311 },

  // Other
  "anchorage, alaska": { lat: 61.2181, lng: -149.9003 },
  "honolulu, hawaii": { lat: 21.3099, lng: -157.8581 },

  // International (a sampling — extend as needed)
  "london, england": { lat: 51.5074, lng: -0.1278 },
  "toronto, ontario": { lat: 43.6532, lng: -79.3832 },
  "paris, ile-de-france": { lat: 48.8566, lng: 2.3522 },
};

// Module-level cache for Nominatim lookups. Persists across requests in the
// same Node process. Null means "tried and failed — don't retry."
const nomCache = new Map<string, LatLng | null>();

// Nominatim rate limit: 1 req/sec. Track last call time.
let lastNominatimCall = 0;

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "TrialMatch/0.1 (clinical trial finder; informational only)";

function normalizeKey(city?: string, state?: string, country?: string): string {
  return [city, state, country]
    .filter(Boolean)
    .map((s) => s!.toLowerCase().trim())
    .join(", ");
}

export async function geocode(
  city?: string,
  state?: string,
  country?: string
): Promise<LatLng | null> {
  if (!city) return null;

  // Try built-in lookup at "city, state" level (covers most US sites)
  const cityState = normalizeKey(city, state);
  if (KNOWN_CITIES[cityState]) return KNOWN_CITIES[cityState];

  // Then try cache
  const fullKey = normalizeKey(city, state, country);
  if (nomCache.has(fullKey)) return nomCache.get(fullKey) ?? null;

  // Fall back to Nominatim — rate limited
  const now = Date.now();
  const sinceLast = now - lastNominatimCall;
  if (sinceLast < 1100) {
    await new Promise((r) => setTimeout(r, 1100 - sinceLast));
  }
  lastNominatimCall = Date.now();

  try {
    const url = new URL(NOMINATIM_BASE);
    url.searchParams.set("q", [city, state, country].filter(Boolean).join(", "));
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "1");
    const res = await fetch(url.toString(), {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
    });
    if (!res.ok) {
      nomCache.set(fullKey, null);
      return null;
    }
    const data = (await res.json()) as Array<{ lat: string; lon: string }>;
    if (!data.length) {
      nomCache.set(fullKey, null);
      return null;
    }
    const result = { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
    nomCache.set(fullKey, result);
    return result;
  } catch (e) {
    console.warn(`[geo] Nominatim error for ${fullKey}:`, e);
    nomCache.set(fullKey, null);
    return null;
  }
}

const MILES_PER_KM = 0.621371;
const EARTH_RADIUS_KM = 6371;

export function haversineMiles(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const km = 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
  return km * MILES_PER_KM;
}

// Parse a free-text patient location ("Los Angeles, CA", "Boston", "London, UK")
// into a city/state/country triple. Best-effort.
export function parsePatientLocation(loc: string): {
  city: string;
  state?: string;
  country?: string;
} {
  const parts = loc.split(",").map((s) => s.trim());
  const city = parts[0];
  let state: string | undefined;
  let country: string | undefined;
  if (parts.length >= 3) {
    state = parts[1];
    country = parts.slice(2).join(", ");
  } else if (parts.length === 2) {
    // Could be "City, State" (US) or "City, Country" (international)
    state = parts[1];
  }
  // Normalize common state abbreviations
  state = expandStateAbbrev(state);
  return { city, state, country };
}

function expandStateAbbrev(s?: string): string | undefined {
  if (!s) return s;
  const map: Record<string, string> = {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas",
    CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
    FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho",
    IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
    KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
    MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
    MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
    NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
    NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
    OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
    SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas",
    UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
    WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
    DC: "District of Columbia",
  };
  const upper = s.toUpperCase().trim();
  return map[upper] ?? s;
}
