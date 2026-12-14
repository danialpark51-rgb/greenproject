import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  PlantIdentificationResult,
  PlantDiagnosisResult,
  PlantCarePlanResult,
  PerenualSpeciesListResponse,
  PerenualSpeciesDetails,
  OpenMeteoWeatherResponse,
  DbUserPlant,
  DbPlantFavorite,
  DbPlantCarePlan,
  DbPlantDiagnosis,
  DbCalendarEvent,
} from '../types/plantIntelligence';

// =============================================================================
// CACHE IMPLEMENTATION (In-Memory for Rate Limiting & Fast Access)
// =============================================================================

const weatherCache = new Map<string, { data: OpenMeteoWeatherResponse; timestamp: number }>();
const perenualSearchCache = new Map<string, { data: PerenualSpeciesListResponse; timestamp: number }>();
const perenualDetailsCache = new Map<string, { data: PerenualSpeciesDetails; timestamp: number }>();

const CACHE_TTL_WEATHER = 15 * 60 * 1000; // 15 mins
const CACHE_TTL_PERENUAL = 60 * 60 * 1000; // 1 hour

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

const LS_KEYS = {
  userPlants: 'gv_local_user_plants_v1',
  favorites: 'gv_local_plant_favorites_v1',
  carePlans: 'gv_local_plant_care_plans_v1',
  diagnoses: 'gv_local_plant_diagnoses_v1',
  calendar: 'gv_local_calendar_events_v1',
};

// Local persistent fallback stores when unauthenticated or DB migrations are pending
let localUserPlants: DbUserPlant[] = readLocalJson<DbUserPlant[]>(LS_KEYS.userPlants, []);
let localPlantFavorites: DbPlantFavorite[] = readLocalJson<DbPlantFavorite[]>(LS_KEYS.favorites, []);
let localPlantCarePlans: DbPlantCarePlan[] = readLocalJson<DbPlantCarePlan[]>(LS_KEYS.carePlans, []);
let localPlantDiagnoses: DbPlantDiagnosis[] = readLocalJson<DbPlantDiagnosis[]>(LS_KEYS.diagnoses, []);
let localCalendarEvents: DbCalendarEvent[] = readLocalJson<DbCalendarEvent[]>(LS_KEYS.calendar, []);

// =============================================================================
// CLIENT IMAGE COMPRESSION, ERROR EXTRACTION & SANITIZATION HELPERS
// =============================================================================

async function extractEdgeFunctionError(
  error: any,
  data: any,
  fallbackMessage: string
): Promise<string> {
  if (data && typeof data === 'object' && typeof data.error === 'string' && data.error.trim()) {
    return data.error;
  }

  const ctx = error?.context;
  if (ctx && typeof ctx.clone === 'function') {
    try {
      const cloned = ctx.clone();
      const bodyJson = await cloned.json();
      if (bodyJson?.error) return String(bodyJson.error);
      if (bodyJson?.message) return String(bodyJson.message);
    } catch {
      try {
        const text = await ctx.text();
        if (text && text.trim()) return text.slice(0, 300);
      } catch {
        // fall through
      }
    }
  } else if (ctx && typeof ctx.json === 'function') {
    try {
      const bodyJson = await ctx.json();
      if (bodyJson?.error) return String(bodyJson.error);
      if (bodyJson?.message) return String(bodyJson.message);
    } catch {
      // fall through
    }
  }

  if (error?.message && !String(error.message).includes('non-2xx')) {
    return String(error.message);
  }
  return fallbackMessage;
}

async function compressBase64ForAI(
  base64OrDataUrl: string,
  mimeType: string = 'image/jpeg'
): Promise<{ base64: string; mimeType: string }> {
  const dataUrlMatch = base64OrDataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  const effectiveMime = dataUrlMatch?.[1] || mimeType || 'image/jpeg';
  const rawBase64 = (dataUrlMatch?.[2] || base64OrDataUrl).trim();

  if (typeof document === 'undefined' || !rawBase64 || rawBase64.length < 350_000) {
    return { base64: rawBase64, mimeType: effectiveMime };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1024;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ base64: rawBase64, mimeType: effectiveMime });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        const stripped = compressedDataUrl.replace(/^data:[^;]+;base64,/, '');
        resolve({ base64: stripped, mimeType: 'image/jpeg' });
      } catch {
        resolve({ base64: rawBase64, mimeType: effectiveMime });
      }
    };
    img.onerror = () => resolve({ base64: rawBase64, mimeType: effectiveMime });
    img.src = dataUrlMatch ? base64OrDataUrl : `data:${effectiveMime};base64,${rawBase64}`;
  });
}

function sanitizePerenualClientPayload<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') {
    if (obj.includes('Upgrade Plans To Premium')) return undefined as unknown as T;
    if (obj.includes('perenual.com') && obj.includes('key=')) return undefined as unknown as T;
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj
      .map(item => sanitizePerenualClientPayload(item))
      .filter(item => item !== undefined) as unknown as T;
  }
  if (typeof obj === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const sv = sanitizePerenualClientPayload(v);
      if (sv !== undefined) cleaned[k] = sv;
    }
    return cleaned as T;
  }
  return obj;
}

async function callLocalPlantIntelligenceApi<T>(
  payload: Record<string, unknown>
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  try {
    const res = await fetch('/api/ai/plant-intelligence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.data) {
      return { ok: true, data: json.data as T };
    }
    return {
      ok: false,
      status: res.status,
      error: json?.error || `Server AI returned status ${res.status}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Unable to reach server AI route.',
    };
  }
}

// =============================================================================
// 1. AI PLANT IDENTIFICATION (Server /api/ai -> Edge Function Fallback)
// =============================================================================

export async function identifyPlantWithAI(
  imageBase64: string,
  mimeType: string = 'image/jpeg'
): Promise<{ success: boolean; data?: PlantIdentificationResult; error?: string }> {
  try {
    const prepared = await compressBase64ForAI(imageBase64, mimeType);
    const body = {
      action: 'identify',
      imageBase64: prepared.base64,
      mimeType: prepared.mimeType,
    };

    const localApiRes = await callLocalPlantIntelligenceApi<PlantIdentificationResult>(body);
    if (localApiRes.ok) {
      return { success: true, data: localApiRes.data };
    }

    // Fall back to Edge Function if local server lacks key or is unreachable
    if (isSupabaseConfigured && (localApiRes.status === 0 || localApiRes.status === 404 || localApiRes.status === 503)) {
      const { data, error } = await supabase.functions.invoke('plant-intelligence', { body });
      if (!error && data?.data) {
        return { success: true, data: data.data as PlantIdentificationResult };
      }
      if (localApiRes.status === 503) {
        return { success: false, error: localApiRes.error };
      }
      const edgeError = await extractEdgeFunctionError(error, data, localApiRes.error);
      return { success: false, error: edgeError };
    }

    return { success: false, error: localApiRes.error };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error calling plant identification.' };
  }
}

// =============================================================================
// 2. AI PLANT DISEASE & HEALTH DIAGNOSIS (Server /api/ai -> Edge Function Fallback)
// =============================================================================

export async function diagnosePlantHealthWithAI(params: {
  imageBase64?: string;
  mimeType?: string;
  plantName?: string;
  symptoms?: string[];
  observations?: string;
}): Promise<{ success: boolean; data?: PlantDiagnosisResult; error?: string }> {
  try {
    const prepared = params.imageBase64
      ? await compressBase64ForAI(params.imageBase64, params.mimeType || 'image/jpeg')
      : undefined;

    const body = {
      action: 'diagnose',
      imageBase64: prepared?.base64,
      mimeType: prepared?.mimeType || params.mimeType || 'image/jpeg',
      plantName: params.plantName,
      symptoms: params.symptoms || [],
      observations: params.observations || '',
    };

    const localApiRes = await callLocalPlantIntelligenceApi<PlantDiagnosisResult>(body);
    if (localApiRes.ok) {
      return { success: true, data: localApiRes.data };
    }

    if (isSupabaseConfigured && (localApiRes.status === 0 || localApiRes.status === 404 || localApiRes.status === 503)) {
      const { data, error } = await supabase.functions.invoke('plant-intelligence', { body });
      if (!error && data?.data) {
        return { success: true, data: data.data as PlantDiagnosisResult };
      }
      if (localApiRes.status === 503) {
        return { success: false, error: localApiRes.error };
      }
      const edgeError = await extractEdgeFunctionError(error, data, localApiRes.error);
      return { success: false, error: edgeError };
    }

    return { success: false, error: localApiRes.error };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error calling disease diagnosis.' };
  }
}

// =============================================================================
// 3. SMART PLANT CARE ADVISOR (Server /api/ai -> Edge Function Fallback)
// =============================================================================

export async function generatePlantCarePlanWithAI(params: {
  plantName: string;
  scientificName?: string;
  location?: string;
  weatherContext?: any;
  indoorOutdoor?: 'Indoor' | 'Outdoor' | 'Balcony' | 'Greenhouse';
  userNotes?: string;
}): Promise<{ success: boolean; data?: PlantCarePlanResult; error?: string }> {
  try {
    const body = {
      action: 'care-advice',
      plantName: params.plantName,
      scientificName: params.scientificName,
      location: params.location,
      weatherContext: params.weatherContext,
      indoorOutdoor: params.indoorOutdoor || 'Outdoor',
      userNotes: params.userNotes || '',
    };

    const localApiRes = await callLocalPlantIntelligenceApi<PlantCarePlanResult>(body);
    if (localApiRes.ok) {
      return { success: true, data: localApiRes.data };
    }

    if (isSupabaseConfigured && (localApiRes.status === 0 || localApiRes.status === 404 || localApiRes.status === 503)) {
      const { data, error } = await supabase.functions.invoke('plant-intelligence', { body });
      if (!error && data?.data) {
        return { success: true, data: data.data as PlantCarePlanResult };
      }
      if (localApiRes.status === 503) {
        return { success: false, error: localApiRes.error };
      }
      const edgeError = await extractEdgeFunctionError(error, data, localApiRes.error);
      return { success: false, error: edgeError };
    }

    return { success: false, error: localApiRes.error };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error calling care advisor.' };
  }
}

// =============================================================================
// 4. PERENUAL PLANT DATABASE (Via Edge Function Proxy)
// =============================================================================

export async function searchPerenualSpecies(params: {
  q?: string;
  page?: number;
  edible?: boolean;
  poisonous?: boolean;
  cycle?: string;
  watering?: string;
  sunlight?: string;
  indoor?: boolean;
}): Promise<{ success: boolean; data?: PerenualSpeciesListResponse; error?: string }> {
  const cacheKey = JSON.stringify(params);
  const cached = perenualSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_PERENUAL) {
    return { success: true, data: cached.data };
  }

  try {
    const { data, error } = await supabase.functions.invoke('plant-intelligence', {
      body: {
        action: 'perenual-search',
        ...params,
      },
    });

    if (error) {
      const exactError = await extractEdgeFunctionError(error, data, 'Failed to search plant database.');
      console.warn('[plantIntelligenceService] Perenual search error:', exactError);
      return { success: false, error: exactError };
    }

    if (data?.error) {
      return { success: false, error: data.error };
    }

    if (data?.data) {
      const cleaned = sanitizePerenualClientPayload(data.data);
      perenualSearchCache.set(cacheKey, { data: cleaned, timestamp: Date.now() });
      return { success: true, data: cleaned };
    }

    return { success: false, error: 'Empty response from plant encyclopedia.' };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error querying Perenual API.' };
  }
}

export async function fetchPerenualSpeciesDetails(
  speciesId: number | string
): Promise<{ success: boolean; data?: PerenualSpeciesDetails; error?: string }> {
  const cacheKey = String(speciesId);
  const cached = perenualDetailsCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_PERENUAL) {
    return { success: true, data: cached.data };
  }

  try {
    const { data, error } = await supabase.functions.invoke('plant-intelligence', {
      body: {
        action: 'perenual-details',
        id: speciesId,
      },
    });

    if (error) {
      const exactError = await extractEdgeFunctionError(error, data, 'Failed to fetch species details.');
      console.warn('[plantIntelligenceService] Perenual details error:', exactError);
      return { success: false, error: exactError };
    }

    if (data?.error) {
      return { success: false, error: data.error };
    }

    if (data?.data) {
      const cleaned = sanitizePerenualClientPayload(data.data);
      perenualDetailsCache.set(cacheKey, { data: cleaned, timestamp: Date.now() });
      return { success: true, data: cleaned };
    }

    return { success: false, error: 'Empty details received from plant encyclopedia.' };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error querying plant details.' };
  }
}

// =============================================================================
// 5. OPEN-METEO WEATHER API (Client-side Direct — No Key Required)
// =============================================================================

export async function fetchWeatherFromOpenMeteo(
  lat: number,
  lon: number
): Promise<{ success: boolean; data?: OpenMeteoWeatherResponse; error?: string }> {
  const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_WEATHER) {
    return { success: true, data: cached.data };
  }

  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(lat));
    url.searchParams.set('longitude', String(lon));
    url.searchParams.set(
      'current',
      'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,soil_temperature_0cm'
    );
    url.searchParams.set(
      'daily',
      'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weather_code'
    );
    url.searchParams.set('timezone', 'auto');

    const res = await fetch(url.toString());
    if (!res.ok) {
      return { success: false, error: `Open-Meteo returned status ${res.status}` };
    }

    const data: OpenMeteoWeatherResponse = await res.json();
    weatherCache.set(cacheKey, { data, timestamp: Date.now() });
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error querying Open-Meteo.' };
  }
}

// Open-Meteo WMO Weather Code Interpreter
export function interpretWeatherCode(code: number): { condition: string; icon: string; severity: 'normal' | 'caution' | 'warning' } {
  switch (code) {
    case 0:
      return { condition: 'Clear sky', icon: 'Sun', severity: 'normal' };
    case 1:
    case 2:
    case 3:
      return { condition: 'Mainly clear to overcast', icon: 'CloudSun', severity: 'normal' };
    case 45:
    case 48:
      return { condition: 'Fog or depositing rime fog', icon: 'CloudFog', severity: 'caution' };
    case 51:
    case 53:
    case 55:
      return { condition: 'Drizzle', icon: 'CloudDrizzle', severity: 'normal' };
    case 61:
    case 63:
    case 65:
      return { condition: 'Rain (Slight to Heavy)', icon: 'CloudRain', severity: 'caution' };
    case 71:
    case 73:
    case 75:
      return { condition: 'Snowfall (Slight to Heavy)', icon: 'Snowflake', severity: 'warning' };
    case 80:
    case 81:
    case 82:
      return { condition: 'Rain showers', icon: 'CloudRain', severity: 'caution' };
    case 95:
    case 96:
    case 99:
      return { condition: 'Thunderstorm with Hail risk', icon: 'CloudLightning', severity: 'warning' };
    default:
      return { condition: 'Variable conditions', icon: 'Cloud', severity: 'normal' };
  }
}

// Contextual Planting Advice derived strictly from real weather measurements
export function generateWeatherPlantingAdvice(weather: OpenMeteoWeatherResponse) {
  const currentTemp = weather.current.temperature_2m;
  const precip = weather.current.precipitation || weather.current.rain || 0;
  const wind = weather.current.wind_speed_10m;
  const humidity = weather.current.relative_humidity_2m;
  const soilTemp = weather.current.soil_temperature_0cm;

  const alerts: string[] = [];
  const plantingSuitability: 'Excellent' | 'Good' | 'Fair' | 'Poor' | 'Hazardous' = (() => {
    if (currentTemp <= 0 || wind > 50) return 'Hazardous';
    if (currentTemp < 5 || currentTemp > 35 || precip > 10) return 'Poor';
    if (currentTemp < 10 || currentTemp > 30 || wind > 30) return 'Fair';
    if (currentTemp >= 15 && currentTemp <= 26 && precip < 2 && wind < 20) return 'Excellent';
    return 'Good';
  })();

  if (currentTemp <= 2) {
    alerts.push('Frost Risk Alert: Ground frost likely. Cover tender foliage or relocate container plants indoors.');
  }
  if (currentTemp >= 33) {
    alerts.push('Heat Stress Warning: High ambient temperatures. Delay bare-root planting and provide afternoon shade.');
  }
  if (wind >= 35) {
    alerts.push('Strong Wind Warning: High wind shear. Stake newly planted saplings and avoid spraying foliar fertilizers.');
  }
  if (precip >= 15) {
    alerts.push('Heavy Precipitation: Saturated topsoil. Delay digging to avoid soil compaction and root asphyxiation.');
  }
  if (humidity <= 25) {
    alerts.push('Low Ambient Humidity: Accelerated transpiration. Check root moisture and consider evening misting.');
  }

  // Watering recommendation based on precipitation
  const wateringGuidance = precip > 5
    ? 'Recent natural rainfall is sufficient (precipitation > 5mm). Skip supplementary irrigation today to prevent root rot.'
    : currentTemp > 28
    ? 'High thermal evaporation. Supplementary deep root watering recommended early in the morning.'
    : 'Standard maintenance moisture. Irrigate according to individual species baseline requirements.';

  return {
    suitability: plantingSuitability,
    wateringGuidance,
    alerts,
    soilTempAvailable: soilTemp !== undefined,
    soilTemp,
  };
}

// =============================================================================
// 6. SHARED MY PLANTS DATABASE CRUD (user_plants)
// =============================================================================

export async function fetchUserPlants(userId?: string): Promise<DbUserPlant[]> {
  if (!isSupabaseConfigured || !userId) {
    return localUserPlants;
  }
  try {
    const { data, error } = await supabase
      .from('user_plants')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (!error && data) {
      localUserPlants = data as DbUserPlant[];
      writeLocalJson(LS_KEYS.userPlants, localUserPlants);
      return data as DbUserPlant[];
    }
    return localUserPlants;
  } catch {
    return localUserPlants;
  }
}

export async function saveUserPlant(
  plant: Omit<DbUserPlant, 'id' | 'created_at' | 'updated_at'>
): Promise<{ success: boolean; data?: DbUserPlant; error?: string }> {
  const tempId = `plant-${Date.now()}`;
  const now = new Date().toISOString();
  const newPlant: DbUserPlant = {
    ...plant,
    id: tempId,
    created_at: now,
    updated_at: now,
  };

  if (!isSupabaseConfigured || !plant.user_id) {
    localUserPlants.unshift(newPlant);
    writeLocalJson(LS_KEYS.userPlants, localUserPlants);
    return { success: true, data: newPlant };
  }

  try {
    const { data, error } = await supabase
      .from('user_plants')
      .insert({
        user_id: plant.user_id,
        common_name: plant.common_name,
        scientific_name: plant.scientific_name,
        family: plant.family,
        category: plant.category,
        location_type: plant.location_type,
        photo_url: plant.photo_url,
        perenual_species_id: plant.perenual_species_id,
        planting_date: plant.planting_date,
        care_status: plant.care_status,
        notes: plant.notes,
      })
      .select()
      .single();

    if (!error && data) {
      localUserPlants.unshift(data as DbUserPlant);
      writeLocalJson(LS_KEYS.userPlants, localUserPlants);
      return { success: true, data: data as DbUserPlant };
    }
    localUserPlants.unshift(newPlant);
    writeLocalJson(LS_KEYS.userPlants, localUserPlants);
    return { success: true, data: newPlant };
  } catch (err: any) {
    localUserPlants.unshift(newPlant);
    writeLocalJson(LS_KEYS.userPlants, localUserPlants);
    return { success: true, data: newPlant };
  }
}

export async function deleteUserPlant(plantId: string, userId?: string): Promise<{ success: boolean }> {
  localUserPlants = localUserPlants.filter((p) => p.id !== plantId);
  writeLocalJson(LS_KEYS.userPlants, localUserPlants);
  if (isSupabaseConfigured && userId) {
    try {
      await supabase.from('user_plants').delete().eq('id', plantId).eq('user_id', userId);
    } catch (err) {
      console.warn('Error deleting plant from DB:', err);
    }
  }
  return { success: true };
}

// =============================================================================
// 7. PLANT FAVORITES CRUD (plant_favorites)
// =============================================================================

export async function fetchUserPlantFavorites(userId?: string): Promise<DbPlantFavorite[]> {
  if (!isSupabaseConfigured || !userId) {
    return localPlantFavorites;
  }
  try {
    const { data, error } = await supabase
      .from('plant_favorites')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (!error && data) {
      localPlantFavorites = data as DbPlantFavorite[];
      writeLocalJson(LS_KEYS.favorites, localPlantFavorites);
      return data as DbPlantFavorite[];
    }
    return localPlantFavorites;
  } catch {
    return localPlantFavorites;
  }
}

export async function togglePlantFavorite(favorite: {
  user_id: string;
  species_id: string;
  common_name: string;
  scientific_name?: string;
  thumbnail_url?: string;
  source?: 'perenual' | 'native_catalog' | 'custom';
}): Promise<{ isFavorited: boolean }> {
  const existingIndex = localPlantFavorites.findIndex(
    (f) => f.species_id === favorite.species_id && f.user_id === favorite.user_id
  );

  if (existingIndex >= 0) {
    localPlantFavorites.splice(existingIndex, 1);
    writeLocalJson(LS_KEYS.favorites, localPlantFavorites);
    if (isSupabaseConfigured) {
      try {
        await supabase
          .from('plant_favorites')
          .delete()
          .eq('user_id', favorite.user_id)
          .eq('species_id', favorite.species_id);
      } catch (err) {
        console.warn('Error removing favorite from DB:', err);
      }
    }
    return { isFavorited: false };
  } else {
    const newFav: DbPlantFavorite = {
      id: `fav-${Date.now()}`,
      user_id: favorite.user_id,
      species_id: favorite.species_id,
      common_name: favorite.common_name,
      scientific_name: favorite.scientific_name || null,
      thumbnail_url: favorite.thumbnail_url || null,
      source: favorite.source || 'perenual',
      created_at: new Date().toISOString(),
    };
    localPlantFavorites.unshift(newFav);
    writeLocalJson(LS_KEYS.favorites, localPlantFavorites);

    if (isSupabaseConfigured) {
      try {
        await supabase.from('plant_favorites').insert({
          user_id: favorite.user_id,
          species_id: favorite.species_id,
          common_name: favorite.common_name,
          scientific_name: favorite.scientific_name,
          thumbnail_url: favorite.thumbnail_url,
          source: favorite.source || 'perenual',
        });
      } catch (err) {
        console.warn('Error saving favorite to DB:', err);
      }
    }
    return { isFavorited: true };
  }
}

// =============================================================================
// 8. PLANTING CALENDAR EVENTS CRUD (planting_calendar_events)
// =============================================================================

export async function fetchCalendarEvents(userId?: string): Promise<DbCalendarEvent[]> {
  if (!isSupabaseConfigured || !userId) {
    return localCalendarEvents;
  }
  try {
    const { data, error } = await supabase
      .from('planting_calendar_events')
      .select('*')
      .eq('user_id', userId)
      .order('event_date', { ascending: true });

    if (!error && data) {
      localCalendarEvents = data as DbCalendarEvent[];
      writeLocalJson(LS_KEYS.calendar, localCalendarEvents);
      return data as DbCalendarEvent[];
    }
    return localCalendarEvents;
  } catch {
    return localCalendarEvents;
  }
}

export async function createCalendarEvent(
  event: Omit<DbCalendarEvent, 'id' | 'created_at' | 'updated_at'>
): Promise<{ success: boolean; data?: DbCalendarEvent; error?: string }> {
  const tempId = `cal-${Date.now()}`;
  const now = new Date().toISOString();
  const newEvent: DbCalendarEvent = {
    ...event,
    id: tempId,
    created_at: now,
    updated_at: now,
  };

  if (!isSupabaseConfigured || !event.user_id) {
    localCalendarEvents.push(newEvent);
    writeLocalJson(LS_KEYS.calendar, localCalendarEvents);
    return { success: true, data: newEvent };
  }

  try {
    const { data, error } = await supabase
      .from('planting_calendar_events')
      .insert({
        user_id: event.user_id,
        plant_id: event.plant_id,
        title: event.title,
        event_category: event.event_category,
        event_date: event.event_date,
        notes: event.notes,
        is_completed: event.is_completed,
        reminder_enabled: event.reminder_enabled,
      })
      .select()
      .single();

    if (!error && data) {
      localCalendarEvents.push(data as DbCalendarEvent);
      writeLocalJson(LS_KEYS.calendar, localCalendarEvents);
      return { success: true, data: data as DbCalendarEvent };
    }
    localCalendarEvents.push(newEvent);
    writeLocalJson(LS_KEYS.calendar, localCalendarEvents);
    return { success: true, data: newEvent };
  } catch (err: any) {
    localCalendarEvents.push(newEvent);
    writeLocalJson(LS_KEYS.calendar, localCalendarEvents);
    return { success: true, data: newEvent };
  }
}

export async function toggleCalendarEventCompleted(
  eventId: string,
  completed: boolean,
  userId?: string
): Promise<{ success: boolean }> {
  const ev = localCalendarEvents.find((e) => e.id === eventId);
  if (ev) ev.is_completed = completed;
  writeLocalJson(LS_KEYS.calendar, localCalendarEvents);

  if (isSupabaseConfigured && userId) {
    try {
      await supabase
        .from('planting_calendar_events')
        .update({ is_completed: completed, updated_at: new Date().toISOString() })
        .eq('id', eventId)
        .eq('user_id', userId);
    } catch (err) {
      console.warn('Error updating calendar event:', err);
    }
  }
  return { success: true };
}

export async function deleteCalendarEvent(eventId: string, userId?: string): Promise<{ success: boolean }> {
  localCalendarEvents = localCalendarEvents.filter((e) => e.id !== eventId);
  writeLocalJson(LS_KEYS.calendar, localCalendarEvents);
  if (isSupabaseConfigured && userId) {
    try {
      await supabase.from('planting_calendar_events').delete().eq('id', eventId).eq('user_id', userId);
    } catch (err) {
      console.warn('Error deleting calendar event:', err);
    }
  }
  return { success: true };
}

// =============================================================================
// 9. PLANT CARE PLANS CRUD (plant_care_plans)
// =============================================================================

export async function savePlantCarePlan(
  plan: Omit<DbPlantCarePlan, 'id' | 'created_at' | 'updated_at'>
): Promise<{ success: boolean; data?: DbPlantCarePlan; error?: string }> {
  const tempId = `plan-${Date.now()}`;
  const now = new Date().toISOString();
  const newPlan: DbPlantCarePlan = {
    ...plan,
    id: tempId,
    created_at: now,
    updated_at: now,
  };

  if (!isSupabaseConfigured || !plan.user_id) {
    localPlantCarePlans.unshift(newPlan);
    writeLocalJson(LS_KEYS.carePlans, localPlantCarePlans);
    return { success: true, data: newPlan };
  }

  try {
    const { data, error } = await supabase
      .from('plant_care_plans')
      .insert({
        user_id: plan.user_id,
        plant_id: plan.plant_id,
        plant_name: plan.plant_name,
        scientific_name: plan.scientific_name,
        watering_schedule: plan.watering_schedule,
        sunlight_guidance: plan.sunlight_guidance,
        soil_fertilizer_guidance: plan.soil_fertilizer_guidance,
        seasonal_tasks: plan.seasonal_tasks,
        care_summary: plan.care_summary,
        full_plan_json: plan.full_plan_json,
      })
      .select()
      .single();

    if (!error && data) {
      localPlantCarePlans.unshift(data as DbPlantCarePlan);
      writeLocalJson(LS_KEYS.carePlans, localPlantCarePlans);
      return { success: true, data: data as DbPlantCarePlan };
    }
    localPlantCarePlans.unshift(newPlan);
    writeLocalJson(LS_KEYS.carePlans, localPlantCarePlans);
    return { success: true, data: newPlan };
  } catch (err: any) {
    localPlantCarePlans.unshift(newPlan);
    writeLocalJson(LS_KEYS.carePlans, localPlantCarePlans);
    return { success: true, data: newPlan };
  }
}

export async function fetchUserPlantCarePlans(userId?: string): Promise<DbPlantCarePlan[]> {
  if (!isSupabaseConfigured || !userId) {
    return localPlantCarePlans;
  }
  try {
    const { data, error } = await supabase
      .from('plant_care_plans')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (!error && data) {
      localPlantCarePlans = data as DbPlantCarePlan[];
      writeLocalJson(LS_KEYS.carePlans, localPlantCarePlans);
      return data as DbPlantCarePlan[];
    }
    return localPlantCarePlans;
  } catch {
    return localPlantCarePlans;
  }
}

// =============================================================================
// 10. PLANT DIAGNOSES CRUD (plant_diagnoses)
// =============================================================================

export async function savePlantDiagnosis(
  diag: Omit<DbPlantDiagnosis, 'id' | 'created_at'>
): Promise<{ success: boolean; data?: DbPlantDiagnosis; error?: string }> {
  const tempId = `diag-${Date.now()}`;
  const now = new Date().toISOString();
  const newDiag: DbPlantDiagnosis = {
    ...diag,
    id: tempId,
    created_at: now,
  };

  if (!isSupabaseConfigured || !diag.user_id) {
    localPlantDiagnoses.unshift(newDiag);
    writeLocalJson(LS_KEYS.diagnoses, localPlantDiagnoses);
    return { success: true, data: newDiag };
  }

  try {
    const { data, error } = await supabase
      .from('plant_diagnoses')
      .insert({
        user_id: diag.user_id,
        plant_id: diag.plant_id,
        plant_name: diag.plant_name,
        photo_url: diag.photo_url,
        symptoms: diag.symptoms,
        observations: diag.observations,
        primary_issue: diag.primary_issue,
        category: diag.category,
        severity: diag.severity,
        confidence: diag.confidence,
        treatment_recommendations: diag.treatment_recommendations,
        prevention_advice: diag.prevention_advice,
        full_diagnosis_json: diag.full_diagnosis_json,
        status: diag.status,
      })
      .select()
      .single();

    if (!error && data) {
      localPlantDiagnoses.unshift(data as DbPlantDiagnosis);
      writeLocalJson(LS_KEYS.diagnoses, localPlantDiagnoses);
      return { success: true, data: data as DbPlantDiagnosis };
    }
    localPlantDiagnoses.unshift(newDiag);
    writeLocalJson(LS_KEYS.diagnoses, localPlantDiagnoses);
    return { success: true, data: newDiag };
  } catch (err: any) {
    localPlantDiagnoses.unshift(newDiag);
    writeLocalJson(LS_KEYS.diagnoses, localPlantDiagnoses);
    return { success: true, data: newDiag };
  }
}

export async function fetchUserPlantDiagnoses(userId?: string): Promise<DbPlantDiagnosis[]> {
  if (!isSupabaseConfigured || !userId) {
    return localPlantDiagnoses;
  }
  try {
    const { data, error } = await supabase
      .from('plant_diagnoses')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (!error && data) {
      localPlantDiagnoses = data as DbPlantDiagnosis[];
      writeLocalJson(LS_KEYS.diagnoses, localPlantDiagnoses);
      return data as DbPlantDiagnosis[];
    }
    return localPlantDiagnoses;
  } catch {
    return localPlantDiagnoses;
  }
}
