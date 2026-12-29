/**
 * Geodetic helpers: Local WGS84 tangent-plane metric projection (ENU)
 * with antimeridian-safe circular mean longitude, plus metric/imperial unit formatting.
 */

const WGS84_A = 6378137.0;
const WGS84_E2 = 0.006694379990141316; // 2*f - f^2
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const METERS_PER_FOOT = 0.3048;
export const SQ_METERS_PER_ACRE = 4046.8564224;
export const SQ_METERS_PER_HECTARE = 10000;
export const SQ_METERS_PER_SQ_FT = METERS_PER_FOOT * METERS_PER_FOOT;

/**
 * Wrap any longitude in degrees to [-180, 180].
 * @param {number} lon
 * @returns {number}
 */
export function wrapLon(lon) {
  let x = ((lon + 180) % 360 + 360) % 360 - 180;
  if (x === -180 && lon > 0) x = 180;
  return x;
}

/**
 * Local tangent-plane metric projection centered on the dataset centroid.
 * Preserves local distances and areas accurately across project-site scales.
 */
export class LocalProjection {
  /**
   * @param {Array<[number, number]>} coords Array of [lon, lat] pairs
   */
  constructor(coords) {
    if (!coords || coords.length === 0) {
      throw new Error('Cannot create LocalProjection from empty coordinates.');
    }

    let sumSin = 0;
    let sumCos = 0;
    let sumLat = 0;

    for (const [lon, lat] of coords) {
      const lonRad = lon * DEG_TO_RAD;
      sumSin += Math.sin(lonRad);
      sumCos += Math.cos(lonRad);
      sumLat += lat;
    }

    this.lon0 = Math.atan2(sumSin, sumCos) * RAD_TO_DEG;
    this.lat0 = sumLat / coords.length;

    const phi0 = this.lat0 * DEG_TO_RAD;
    const sinPhi = Math.sin(phi0);
    const cosPhi = Math.cos(phi0);
    const denom = 1 - WGS84_E2 * sinPhi * sinPhi;
    const sqrtDenom = Math.sqrt(denom);

    // Prime vertical (N) and meridional (M) radii of curvature on WGS84
    this.N = WGS84_A / sqrtDenom;
    this.M = (WGS84_A * (1 - WGS84_E2)) / (denom * sqrtDenom);
    this.metersPerDegLon = this.N * Math.max(cosPhi, 1e-9) * DEG_TO_RAD;
    this.metersPerDegLat = this.M * DEG_TO_RAD;
  }

  /**
   * Project [lon, lat] in degrees to local East-North { x, y } in meters.
   * @param {number} lon
   * @param {number} lat
   * @returns {{ x: number, y: number }}
   */
  toLocal(lon, lat) {
    const dLon = wrapLon(lon - this.lon0);
    const dLat = lat - this.lat0;
    return {
      x: dLon * this.metersPerDegLon,
      y: dLat * this.metersPerDegLat,
    };
  }

  /**
   * Unproject local { x, y } meters back to [lon, lat] in WGS84 degrees.
   * @param {number} x
   * @param {number} y
   * @returns {[number, number]}
   */
  toWgs84(x, y) {
    const lon = wrapLon(this.lon0 + x / this.metersPerDegLon);
    const lat = Math.max(-90, Math.min(90, this.lat0 + y / this.metersPerDegLat));
    return [lon, lat];
  }
}

/**
 * Format area into readable primary and secondary strings.
 * @param {number} sqMeters
 * @param {'metric'|'imperial'} [unitSystem='imperial']
 * @returns {{ primary: string, secondary: string }}
 */
export function formatArea(sqMeters, unitSystem = 'imperial') {
  if (!Number.isFinite(sqMeters) || sqMeters < 0) {
    return { primary: '0', secondary: '' };
  }
  const acres = sqMeters / SQ_METERS_PER_ACRE;
  const hectares = sqMeters / SQ_METERS_PER_HECTARE;
  const sqKm = sqMeters / 1e6;
  const sqFt = sqMeters / SQ_METERS_PER_SQ_FT;

  if (unitSystem === 'metric') {
    if (sqMeters >= 1e6) {
      return {
        primary: `${sqKm.toFixed(2)} km²`,
        secondary: `${hectares.toFixed(1)} ha · ${acres.toFixed(1)} ac`,
      };
    }
    if (hectares >= 1) {
      return {
        primary: `${hectares.toFixed(2)} ha`,
        secondary: `${Math.round(sqMeters).toLocaleString()} m² · ${acres.toFixed(2)} ac`,
      };
    }
    return {
      primary: `${Math.round(sqMeters).toLocaleString()} m²`,
      secondary: `${hectares.toFixed(3)} ha · ${acres.toFixed(2)} ac`,
    };
  }

  // Imperial primary (acres / sq ft), metric secondary
  if (acres >= 0.25) {
    return {
      primary: `${acres >= 100 ? acres.toFixed(1) : acres.toFixed(2)} ac`,
      secondary: `${hectares.toFixed(2)} ha · ${Math.round(sqMeters).toLocaleString()} m²`,
    };
  }
  return {
    primary: `${Math.round(sqFt).toLocaleString()} sq ft`,
    secondary: `${acres.toFixed(3)} ac · ${Math.round(sqMeters).toLocaleString()} m²`,
  };
}

/**
 * Format distance in meters into metric or imperial display string.
 * @param {number} meters
 * @param {'metric'|'imperial'} [unitSystem='imperial']
 * @returns {string}
 */
export function formatDistance(meters, unitSystem = 'imperial') {
  if (!Number.isFinite(meters)) return '0 m';
  if (unitSystem === 'metric') {
    if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
    if (meters >= 10) return `${meters.toFixed(1)} m`;
    return `${meters.toFixed(2)} m`;
  }
  const feet = meters / METERS_PER_FOOT;
  const miles = feet / 5280;
  if (miles >= 0.5) return `${miles.toFixed(2)} mi`;
  if (feet >= 10) return `${feet.toFixed(1)} ft`;
  return `${feet.toFixed(2)} ft`;
}

// Accept one ring or a list of rings. A site with groups has one ring for each.
export const ringList = (rings) =>
  !rings?.length ? [] : Array.isArray(rings[0][0]) ? rings : [rings];
