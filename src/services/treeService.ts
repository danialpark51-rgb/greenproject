import { supabase } from '../lib/supabase';
import {
  DbTree,
  DbCareTask,
  DbGrowthLog,
  DbAdoption,
  DbHealthRecord,
  RegisterTreeInput,
  CreateCareTaskInput,
  CreateGrowthLogInput,
  AdoptTreeInput,
  CreateHealthRecordInput,
  CareTaskType
} from '../types/tree';

// Fallback initial seeds displayed when Supabase tables are freshly initialized or empty
export const FALLBACK_TREES: DbTree[] = [
  {
    id: 'b1-tree-101',
    tree_code: 'GV-OAK-9821',
    name: 'Council Bur Oak Twin',
    species: 'Bur Oak',
    scientific_name: 'Quercus macrocarpa',
    planting_date: '2024-04-12',
    location_description: 'Cedar Bend Urban Canopy Phase II, Upper Mississippi Watershed',
    latitude: 44.9778,
    longitude: -93.2650,
    photo_url: 'https://images.unsplash.com/photo-1542273917363-3b1817f69a2d?auto=format&fit=crop&w=600&q=80',
    health_status: 'thriving',
    height_meters: 3.4,
    dbh_cm: 8.6,
    carbon_offset_kg: 58.4,
    notes: 'Exceptional deep root anchoring. Native mycorrhizal inoculum applied at planting.',
    user_id: null,
    created_at: '2024-04-12T10:00:00Z',
    updated_at: '2026-11-18T14:30:00Z'
  },
  {
    id: 'b1-tree-102',
    tree_code: 'GV-MAN-4019',
    name: 'Biscayne Sentinel Mangrove',
    species: 'Red Mangrove',
    scientific_name: 'Rhizophora mangle',
    planting_date: '2025-02-04',
    location_description: 'Pelican Shoals Estuary, Biscayne Coastal Biosphere',
    latitude: 25.7617,
    longitude: -80.1918,
    photo_url: 'https://images.unsplash.com/photo-1513836279014-a89f7a76ae86?auto=format&fit=crop&w=600&q=80',
    health_status: 'thriving',
    height_meters: 1.8,
    dbh_cm: 4.2,
    carbon_offset_kg: 84.1,
    notes: 'Prop roots expanding rapidly. Salinity resilience verified.',
    user_id: null,
    created_at: '2025-02-04T09:00:00Z',
    updated_at: '2026-11-20T11:00:00Z'
  },
  {
    id: 'b1-tree-103',
    tree_code: 'GV-CED-1104',
    name: 'Skykomish Western Red Cedar',
    species: 'Western Red Cedar',
    scientific_name: 'Thuja plicata',
    planting_date: '2023-10-15',
    location_description: 'Skykomish River Corridor Buffer, Cascadia Old Growth',
    latitude: 47.6062,
    longitude: -122.3321,
    photo_url: 'https://images.unsplash.com/photo-1448375240586-882707db888b?auto=format&fit=crop&w=600&q=80',
    health_status: 'attention_required',
    height_meters: 4.2,
    dbh_cm: 11.2,
    carbon_offset_kg: 92.6,
    notes: 'Soil moisture telemetry detected lower hydration. Supplementary mulch and trickle irrigation requested.',
    user_id: null,
    created_at: '2023-10-15T08:00:00Z',
    updated_at: '2026-11-22T16:00:00Z'
  }
];

function readTreeLocal<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeTreeLocal<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota failures
  }
}

const TREE_LS = {
  trees: 'gv_local_trees_v1',
  tasks: 'gv_local_care_tasks_v1',
  growth: 'gv_local_growth_logs_v1',
  adoptions: 'gv_local_adoptions_v1',
  health: 'gv_local_health_records_v1',
};

const DEFAULT_LOCAL_TASKS: DbCareTask[] = [
  {
    id: 'task-1',
    tree_id: 'b1-tree-103',
    user_id: null,
    task_type: 'Mulching',
    title: 'Apply 3-inch cedar woodchip mulch collar',
    description: 'Protect root flare from heat stress and suppress competitive grass.',
    due_date: new Date(Date.now() + 86400000).toISOString().split('T')[0],
    completed: false,
    completed_at: null,
    priority: 'high',
    created_at: new Date().toISOString()
  },
  {
    id: 'task-2',
    tree_id: 'b1-tree-101',
    user_id: null,
    task_type: 'Inspection',
    title: 'Pre-winter dormant root flare inspection',
    description: 'Ensure soil settling has not buried root flare post-rain.',
    due_date: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0],
    completed: false,
    completed_at: null,
    priority: 'medium',
    created_at: new Date().toISOString()
  }
];

// Persistent runtime cache when offline or migrations are pending execution
let localTreesCache: DbTree[] = readTreeLocal<DbTree[]>(TREE_LS.trees, [...FALLBACK_TREES]);
let localTasksCache: DbCareTask[] = readTreeLocal<DbCareTask[]>(TREE_LS.tasks, DEFAULT_LOCAL_TASKS);
let localGrowthCache: DbGrowthLog[] = readTreeLocal<DbGrowthLog[]>(TREE_LS.growth, []);
let localAdoptionsCache: DbAdoption[] = readTreeLocal<DbAdoption[]>(TREE_LS.adoptions, []);
let localHealthCache: DbHealthRecord[] = readTreeLocal<DbHealthRecord[]>(TREE_LS.health, []);

// ==========================================
// A & B. TREE REGISTRATION & MY TREES
// ==========================================

export async function fetchTrees(options?: { userId?: string; search?: string }): Promise<{
  data: DbTree[];
  error: Error | null;
  fromSupabase: boolean;
}> {
  try {
    // When requesting personal trees, query the base 'trees' table where authenticated user has full RLS access.
    // When exploring public community trees, query the security-barrier 'public_trees' view.
    const target = options?.userId ? 'trees' : 'public_trees';
    let query = supabase.from(target).select('*').order('created_at', { ascending: false });

    if (options?.userId) {
      query = query.eq('user_id', options.userId);
    }

    const { data, error } = await query;

    if (error) {
      console.warn(`[Greenverse Trees] Notice on fetching from ${target}:`, error.message);
      // Filter local cache gracefully
      let filtered = [...localTreesCache];
      if (options?.userId) {
        filtered = filtered.filter(t => t.user_id === options.userId);
      }
      if (options?.search) {
        const s = options.search.toLowerCase();
        filtered = filtered.filter(t =>
          t.tree_code.toLowerCase().includes(s) ||
          t.species.toLowerCase().includes(s) ||
          (t.name && t.name.toLowerCase().includes(s))
        );
      }
      return { data: filtered, error: new Error(error.message), fromSupabase: false };
    }

    if (data && data.length > 0) {
      // Merge unique entries to local cache
      const map = new Map<string, DbTree>();
      data.forEach((t: DbTree) => map.set(t.id, t));
      localTreesCache.forEach(t => {
        if (!map.has(t.id)) map.set(t.id, t);
      });
      return { data, error: null, fromSupabase: true };
    }

    // If database returned 0 rows, return local baseline
    let result = localTreesCache;
    if (options?.userId) {
      result = result.filter(t => t.user_id === options.userId);
    }
    return { data: result, error: null, fromSupabase: true };
  } catch (err: any) {
    return { data: localTreesCache, error: err, fromSupabase: false };
  }
}

export async function fetchTreeByIdOrCode(idOrCode: string): Promise<DbTree | null> {
  try {
    // 1. Try public_trees view first for public accessibility
    const { data: byId } = await supabase.from('public_trees').select('*').eq('id', idOrCode).maybeSingle();
    if (byId) return byId as DbTree;

    const { data: byCode } = await supabase.from('public_trees').select('*').eq('tree_code', idOrCode).maybeSingle();
    if (byCode) return byCode as DbTree;

    // 2. Fallback to base trees table if authenticated owner
    const { data: rawById } = await supabase.from('trees').select('*').eq('id', idOrCode).maybeSingle();
    if (rawById) return rawById as DbTree;
  } catch (err) {
    console.warn('[Greenverse Trees] ID lookup exception:', err);
  }

  // Check local cache
  const found = localTreesCache.find(t => t.id === idOrCode || t.tree_code.toUpperCase() === idOrCode.toUpperCase());
  return found || null;
}

export async function registerTree(input: RegisterTreeInput, userId?: string): Promise<{
  data: DbTree | null;
  error: Error | null;
  fromSupabase: boolean;
}> {
  // Generate distinct passport code: GV-TR-XXXXX
  const randomSuffix = Math.random().toString(36).substring(2, 7).toUpperCase();
  const treeCode = `GV-TR-${randomSuffix}`;

  const payload = {
    tree_code: treeCode,
    name: input.name?.trim() || input.species,
    species: input.species.trim(),
    scientific_name: input.scientific_name?.trim() || null,
    planting_date: input.planting_date,
    location_description: input.location_description.trim(),
    latitude: input.latitude !== undefined && input.latitude !== null ? Number(input.latitude) : null,
    longitude: input.longitude !== undefined && input.longitude !== null ? Number(input.longitude) : null,
    photo_url: input.photo_url || null,
    health_status: input.health_status,
    height_meters: input.height_meters ? Number(input.height_meters) : 1.2,
    dbh_cm: input.dbh_cm ? Number(input.dbh_cm) : 2.5,
    carbon_offset_kg: Number(((input.height_meters || 1.2) * 5.2).toFixed(1)),
    notes: input.notes?.trim() || null,
    user_id: userId || null,
    is_private_location: input.is_private_location || false,
    is_archived: false,
  };

  try {
    const { data, error } = await supabase.from('trees').insert(payload).select().single();

    if (error) {
      console.warn('[Greenverse Trees] Supabase insertion error:', error.message);
      // Construct realistic local entry with note on database sync
      const localTree: DbTree = {
        id: `tree-${Date.now()}`,
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      localTreesCache.unshift(localTree);
      writeTreeLocal(TREE_LS.trees, localTreesCache);
      return { data: localTree, error: new Error(error.message), fromSupabase: false };
    }

    if (data) {
      localTreesCache.unshift(data as DbTree);
      writeTreeLocal(TREE_LS.trees, localTreesCache);
      return { data: data as DbTree, error: null, fromSupabase: true };
    }
  } catch (err: any) {
    const localTree: DbTree = {
      id: `tree-${Date.now()}`,
      ...payload,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    localTreesCache.unshift(localTree);
    writeTreeLocal(TREE_LS.trees, localTreesCache);
    return { data: localTree, error: err, fromSupabase: false };
  }

  return { data: null, error: new Error('Unknown registration error occurred.'), fromSupabase: false };
}

// ==========================================
// E. GROWTH JOURNAL
// ==========================================

export async function fetchGrowthLogs(treeId: string): Promise<DbGrowthLog[]> {
  try {
    const { data, error } = await supabase
      .from('public_growth_logs')
      .select('*')
      .eq('tree_id', treeId)
      .order('recorded_date', { ascending: false });

    if (!error && data && data.length > 0) {
      return data as DbGrowthLog[];
    }
  } catch (err) {
    console.warn('[Greenverse Growth] fetch error:', err);
  }

  return localGrowthCache.filter(g => g.tree_id === treeId);
}

export async function createGrowthLog(input: CreateGrowthLogInput, userId?: string): Promise<{
  data: DbGrowthLog | null;
  error: Error | null;
}> {
  const payload = {
    tree_id: input.tree_id,
    user_id: userId || null,
    recorded_date: input.recorded_date,
    height_meters: input.height_meters ? Number(input.height_meters) : null,
    dbh_cm: input.dbh_cm ? Number(input.dbh_cm) : null,
    health_status: input.health_status,
    observations: input.observations?.trim() || null,
    photo_url: input.photo_url || null,
  };

  try {
    const { data, error } = await supabase.from('tree_growth_logs').insert(payload).select().single();

    if (!error && data) {
      localGrowthCache.unshift(data as DbGrowthLog);
      writeTreeLocal(TREE_LS.growth, localGrowthCache);

      // Also update tree biometrics in trees table
      if (input.height_meters || input.dbh_cm || input.health_status) {
        await supabase.from('trees').update({
          ...(input.height_meters ? { height_meters: Number(input.height_meters) } : {}),
          ...(input.dbh_cm ? { dbh_cm: Number(input.dbh_cm) } : {}),
          health_status: input.health_status,
          updated_at: new Date().toISOString()
        }).eq('id', input.tree_id);
      }

      return { data: data as DbGrowthLog, error: null };
    }

    if (error) {
      const fallbackLog: DbGrowthLog = {
        id: `growth-${Date.now()}`,
        ...payload,
        created_at: new Date().toISOString(),
      };
      localGrowthCache.unshift(fallbackLog);
      writeTreeLocal(TREE_LS.growth, localGrowthCache);
      return { data: fallbackLog, error: new Error(error.message) };
    }
  } catch (err: any) {
    const fallbackLog: DbGrowthLog = {
      id: `growth-${Date.now()}`,
      ...payload,
      created_at: new Date().toISOString(),
    };
    localGrowthCache.unshift(fallbackLog);
    writeTreeLocal(TREE_LS.growth, localGrowthCache);
    return { data: fallbackLog, error: err };
  }

  return { data: null, error: new Error('Failed to record growth update.') };
}

// ==========================================
// F. ADOPT-A-TREE / GUARDIANSHIP
// ==========================================

export async function fetchTreeAdoptions(treeId?: string): Promise<DbAdoption[]> {
  try {
    let q = supabase.from('public_tree_adoptions').select('*').order('adoption_date', { ascending: false });
    if (treeId) q = q.eq('tree_id', treeId);
    const { data, error } = await q;

    if (!error && data && data.length > 0) {
      return data as DbAdoption[];
    }
  } catch (err) {
    console.warn('[Greenverse Adoptions] fetch error:', err);
  }

  return treeId ? localAdoptionsCache.filter(a => a.tree_id === treeId) : localAdoptionsCache;
}

export async function concludeTreeAdoption(adoptionId: string): Promise<{
  success: boolean;
  error: Error | null;
}> {
  try {
    const { data, error } = await supabase.rpc('conclude_tree_adoption', {
      p_adoption_id: adoptionId,
    });
    if (error) {
      return { success: false, error: new Error(error.message) };
    }
    // Update local cache
    localAdoptionsCache = localAdoptionsCache.map(a =>
      a.id === adoptionId ? { ...a, status: 'concluded' } : a
    );
    return { success: true, error: null };
  } catch (err: any) {
    return { success: false, error: err };
  }
}

export async function adoptTree(input: AdoptTreeInput, userId: string): Promise<{
  data: DbAdoption | null;
  error: Error | null;
}> {
  // Check local cache for duplicate active adoption
  const alreadyAdoptedLocally = localAdoptionsCache.some(
    a => a.tree_id === input.tree_id && a.user_id === userId && a.status === 'active'
  );
  if (alreadyAdoptedLocally) {
    return { data: null, error: new Error('You are already an active guardian for this tree.') };
  }

  const payload = {
    tree_id: input.tree_id,
    user_id: userId,
    guardian_name: input.guardian_name.trim(),
    guardian_message: input.guardian_message?.trim() || null,
    adoption_date: new Date().toISOString(),
    status: 'active' as const,
  };

  try {
    const { data, error } = await supabase.from('tree_adoptions').insert(payload).select().single();

    if (!error && data) {
      localAdoptionsCache.unshift(data as DbAdoption);
      writeTreeLocal(TREE_LS.adoptions, localAdoptionsCache);
      return { data: data as DbAdoption, error: null };
    }

    if (error) {
      if (error.message.includes('unique') || error.code === '23505') {
        return { data: null, error: new Error('You have already adopted this tree.') };
      }
      const fallbackAdoption: DbAdoption = {
        id: `adopt-${Date.now()}`,
        ...payload,
        created_at: new Date().toISOString(),
      };
      localAdoptionsCache.unshift(fallbackAdoption);
      writeTreeLocal(TREE_LS.adoptions, localAdoptionsCache);
      return { data: fallbackAdoption, error: new Error(error.message) };
    }
  } catch (err: any) {
    const fallbackAdoption: DbAdoption = {
      id: `adopt-${Date.now()}`,
      ...payload,
      created_at: new Date().toISOString(),
    };
    localAdoptionsCache.unshift(fallbackAdoption);
    writeTreeLocal(TREE_LS.adoptions, localAdoptionsCache);
    return { data: fallbackAdoption, error: err };
  }

  return { data: null, error: new Error('Adoption request could not be processed.') };
}

// ==========================================
// G. TREE CARE & SURVIVAL PLANNER & TASKS
// ==========================================

export async function fetchTreeCareTasks(treeId?: string): Promise<DbCareTask[]> {
  try {
    let q = supabase.from('public_tree_care_tasks').select('*').order('due_date', { ascending: true });
    if (treeId) q = q.eq('tree_id', treeId);
    const { data, error } = await q;

    if (!error && data && data.length > 0) {
      return data as DbCareTask[];
    }
  } catch (err) {
    console.warn('[Greenverse Tasks] fetch error:', err);
  }

  return treeId ? localTasksCache.filter(t => t.tree_id === treeId) : localTasksCache;
}

export async function createCareTask(input: CreateCareTaskInput, userId?: string): Promise<{
  data: DbCareTask | null;
  error: Error | null;
}> {
  const payload = {
    tree_id: input.tree_id || null,
    user_id: userId || null,
    task_type: input.task_type,
    title: input.title.trim(),
    description: input.description?.trim() || null,
    due_date: input.due_date,
    priority: input.priority,
  };

  try {
    const { data, error } = await supabase.from('tree_care_tasks').insert(payload).select().single();

    if (!error && data) {
      localTasksCache.unshift(data as DbCareTask);
      writeTreeLocal(TREE_LS.tasks, localTasksCache);
      return { data: data as DbCareTask, error: null };
    }

    if (error) {
      const fallbackTask: DbCareTask = {
        id: `task-${Date.now()}`,
        ...payload,
        completed: false,
        completed_at: null,
        created_at: new Date().toISOString(),
      };
      localTasksCache.unshift(fallbackTask);
      writeTreeLocal(TREE_LS.tasks, localTasksCache);
      return { data: fallbackTask, error: new Error(error.message) };
    }
  } catch (err: any) {
    const fallbackTask: DbCareTask = {
      id: `task-${Date.now()}`,
      ...payload,
      completed: false,
      completed_at: null,
      created_at: new Date().toISOString(),
    };
    localTasksCache.unshift(fallbackTask);
    writeTreeLocal(TREE_LS.tasks, localTasksCache);
    return { data: fallbackTask, error: err };
  }

  return { data: null, error: new Error('Task creation could not be completed.') };
}

export async function toggleCareTask(taskId: string, completed: boolean): Promise<boolean> {
  const completed_at = completed ? new Date().toISOString() : null;

  if (!taskId.startsWith('task-')) {
    try {
      const { data, error } = await supabase.rpc('toggle_care_task', {
        p_task_id: taskId,
        p_completed: completed,
      });

      if (!error && data) {
        localTasksCache = localTasksCache.map(t =>
          t.id === taskId ? { ...t, completed: data.completed, completed_at: data.completed_at, completed_by: data.completed_by } : t
        );
        writeTreeLocal(TREE_LS.tasks, localTasksCache);
        return true;
      }
      if (error) {
        console.warn('[Greenverse Tasks] RPC toggle error:', error.message);
      }
    } catch (err) {
      console.warn('[Greenverse Tasks] Toggle exception:', err);
    }
  }

  localTasksCache = localTasksCache.map(t =>
    t.id === taskId ? { ...t, completed, completed_at } : t
  );
  writeTreeLocal(TREE_LS.tasks, localTasksCache);
  return true;
}

// Rule-based seasonal care planner
export function getSpeciesCareGuidelines(species: string): {
  wateringRule: string;
  mulchRule: string;
  inspectionSeason: string;
  winterPrep: string;
} {
  const s = species.toLowerCase();

  if (s.includes('oak')) {
    return {
      wateringRule: 'Deep monthly soak during hot summer droughts (15-20 gal). Avoid saturated roots.',
      mulchRule: '2-3 inches organic hardwood mulch spread to drip-line, 3 inches away from trunk collar.',
      inspectionSeason: 'Early Autumn: inspect lower canopy for vein necrosis or gall wasps.',
      winterPrep: 'Protect young stems from rodent gnawing with breathable mesh tree guard.'
    };
  }

  if (s.includes('cedar') || s.includes('spruce')) {
    return {
      wateringRule: 'Moisture retentive: trickle water bi-weekly during dry spells. Requires 50%+ root humidity.',
      mulchRule: '3-4 inches acidic cedar or pine needle mulch to stabilize root temperature.',
      inspectionSeason: 'Late Spring: inspect branch tips for desiccation or spider mites.',
      winterPrep: 'Lightly brush heavy wet snow loads off young lateral branches to prevent limb shear.'
    };
  }

  if (s.includes('mangrove')) {
    return {
      wateringRule: 'Brackish or tidal flush daily. Ensure aerial lenticels remain unblocked by silt runoff.',
      mulchRule: 'Organic marine detritus. No standard terrestrial wood mulch needed.',
      inspectionSeason: 'Post-storm tidal cycle: check prop root stability and sediment deposition.',
      winterPrep: 'Monitor cold snaps: mangroves suffer damage if air temperature drops below 4°C.'
    };
  }

  // Default keystone hardwood rules
  return {
    wateringRule: '10 gallons per caliper inch weekly during establishment years 1-3.',
    mulchRule: 'Donut-shaped mulch ring 3 feet wide, keeping root flare completely exposed.',
    inspectionSeason: 'Mid-summer: check leaf vigor, leaf color chlorosis, and soil probe reading.',
    winterPrep: 'Apply deep watering in late autumn prior to ground freeze.'
  };
}

// ==========================================
// H. TREE HEALTH RECORDS
// ==========================================

export async function fetchHealthRecords(treeId?: string): Promise<DbHealthRecord[]> {
  try {
    let q = supabase.from('tree_health_records').select('*').order('recorded_date', { ascending: false });
    if (treeId) q = q.eq('tree_id', treeId);
    const { data, error } = await q;

    if (!error && data && data.length > 0) {
      return data as DbHealthRecord[];
    }
  } catch (err) {
    console.warn('[Greenverse Health] fetch error:', err);
  }

  return treeId ? localHealthCache.filter(h => h.tree_id === treeId) : localHealthCache;
}

export async function createHealthRecord(input: CreateHealthRecordInput, userId?: string): Promise<{
  data: DbHealthRecord | null;
  error: Error | null;
}> {
  // Generate rule-based organic triage suggestion
  let suggested = input.suggested_actions;
  if (!suggested) {
    if (input.symptoms.includes('Yellowing Foliage / Chlorosis')) {
      suggested = 'Rule-based Suggestion: Aerate soil to prevent root saturation; apply balanced chelated iron biostimulant.';
    } else if (input.symptoms.includes('Leaf Wilting & Flagging')) {
      suggested = 'Rule-based Suggestion: Inspect root zone for desiccation. Provide deep trickle irrigation immediately.';
    } else if (input.symptoms.includes('Bark Lesions or Cankers')) {
      suggested = 'Rule-based Suggestion: Sterilize pruning tools; apply organic copper fungicide spray during dormancy.';
    } else {
      suggested = 'Rule-based Suggestion: Expand mulch perimeter and monitor moisture telemetry weekly.';
    }
  }

  const payload = {
    tree_id: input.tree_id,
    user_id: userId || null,
    recorded_date: input.recorded_date,
    symptoms: input.symptoms,
    observations: input.observations.trim(),
    severity: input.severity,
    suggested_actions: suggested,
    status: 'open' as const,
  };

  try {
    const { data, error } = await supabase.from('tree_health_records').insert(payload).select().single();

    if (!error && data) {
      localHealthCache.unshift(data as DbHealthRecord);
      writeTreeLocal(TREE_LS.health, localHealthCache);

      // If severity is severe, update tree health status
      if (input.severity === 'severe') {
        await supabase.from('trees').update({
          health_status: 'attention_required',
          updated_at: new Date().toISOString()
        }).eq('id', input.tree_id);
      }

      return { data: data as DbHealthRecord, error: null };
    }

    if (error) {
      const fallbackRecord: DbHealthRecord = {
        id: `health-${Date.now()}`,
        ...payload,
        created_at: new Date().toISOString(),
      };
      localHealthCache.unshift(fallbackRecord);
      writeTreeLocal(TREE_LS.health, localHealthCache);
      return { data: fallbackRecord, error: new Error(error.message) };
    }
  } catch (err: any) {
    const fallbackRecord: DbHealthRecord = {
      id: `health-${Date.now()}`,
      ...payload,
      created_at: new Date().toISOString(),
    };
    localHealthCache.unshift(fallbackRecord);
    writeTreeLocal(TREE_LS.health, localHealthCache);
    return { data: fallbackRecord, error: err };
  }

  return { data: null, error: new Error('Health record could not be saved.') };
}

// ==========================================
// AI DIAGNOSIS via Supabase Edge Function
// ==========================================

export interface AIDiagnosisRequest {
  symptoms: string[];
  observations: string;
  severity: 'mild' | 'moderate' | 'severe';
  speciesName?: string;
  photo_url?: string;
}

export interface AIDiagnosisResponse {
  diagnosis: string;
  confidence: 'High' | 'Moderate' | 'Low';
  likely_causes: string[];
  treatment_steps: string[];
  preventive_measures: string[];
  follow_up: string;
  disclaimer: string;
  model: string;
  ai_powered: boolean;
  error?: boolean;
  fallback?: boolean;
}

async function readEdgeInvokeError(error: any, data: any, fallback: string): Promise<string> {
  if (data && typeof data === 'object' && typeof data.error === 'string' && data.error.trim()) {
    return data.error;
  }
  const ctx = error?.context;
  if (ctx && typeof ctx.clone === 'function') {
    try {
      const j = await ctx.clone().json();
      if (j?.error) return String(j.error);
      if (j?.message) return String(j.message);
    } catch {
      try {
        const t = await ctx.text();
        if (t && t.trim()) return t.slice(0, 300);
      } catch {
        // fall through
      }
    }
  }
  if (error?.message && !String(error.message).includes('non-2xx')) {
    return String(error.message);
  }
  return fallback;
}

/**
 * Calls the Supabase Edge Function `tree-diagnosis` (with unified `plant-intelligence` fallback)
 * which proxies to Google Gemini API. API key is NEVER exposed in client code.
 */
export async function runAIDiagnosis(
  request: AIDiagnosisRequest
): Promise<{ data: AIDiagnosisResponse | null; error: Error | null }> {
  let primaryErrorMsg = '';

  // Primary: Local full-stack Express endpoint (/api/ai/tree-diagnosis) using @google/genai
  try {
    const localRes = await fetch('/api/ai/tree-diagnosis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    const localJson = await localRes.json().catch(() => ({}));
    if (localRes.ok && localJson?.diagnosis) {
      return { data: localJson as AIDiagnosisResponse, error: null };
    }
    primaryErrorMsg = localJson?.error || `Server diagnosis status ${localRes.status}`;
    if (localRes.status !== 404 && localRes.status !== 503) {
      return { data: null, error: new Error(primaryErrorMsg) };
    }
  } catch (err: any) {
    primaryErrorMsg = err?.message || 'Local AI diagnosis endpoint unreachable';
  }

  // Secondary: Supabase Edge Function `tree-diagnosis`
  try {
    const { data, error } = await supabase.functions.invoke('tree-diagnosis', {
      body: request,
    });

    if (!error && data && !data.error) {
      return { data: data as AIDiagnosisResponse, error: null };
    }
    const edgeErr = await readEdgeInvokeError(error, data, '');
    if (edgeErr && !primaryErrorMsg) primaryErrorMsg = edgeErr;
  } catch (err: any) {
    if (!primaryErrorMsg) primaryErrorMsg = err?.message || 'tree-diagnosis network error';
  }

  // Tertiary: unified `plant-intelligence` Edge Function (`action: 'diagnose'`)
  try {
    const { data, error } = await supabase.functions.invoke('plant-intelligence', {
      body: {
        action: 'diagnose',
        plantName: request.speciesName || 'Urban Tree',
        symptoms: request.symptoms || [],
        observations: [request.observations, request.severity ? `Severity: ${request.severity}` : ''].filter(Boolean).join('. '),
      },
    });

    if (error) {
      return { data: null, error: new Error(primaryErrorMsg || 'AI diagnosis service unavailable') };
    }
    if (data?.error) {
      return { data: null, error: new Error(data.error) };
    }

    const d = data?.data;
    if (!d) {
      return { data: null, error: new Error('Empty response from AI diagnosis service') };
    }

    // Support both plant-intelligence schema (primaryIssue / otherPlausibleCauses / treatmentRecommendations / preventionAdvice)
    // and direct diagnosis schema cleanly
    const rawConfidence = String(d.confidence || '').trim();
    let confLevel: 'High' | 'Moderate' | 'Low' = 'Moderate';
    if (rawConfidence === 'High' || rawConfidence === 'Moderate' || rawConfidence === 'Low') {
      confLevel = rawConfidence;
    } else {
      const confNum = Number(d.confidence);
      if (Number.isFinite(confNum)) {
        confLevel = confNum >= 80 ? 'High' : confNum >= 50 ? 'Moderate' : 'Low';
      }
    }

    const treatmentSteps = Array.isArray(d.treatmentRecommendations)
      ? d.treatmentRecommendations
      : Array.isArray(d.immediateActions)
      ? d.immediateActions
      : Array.isArray(d.treatment_steps)
      ? d.treatment_steps
      : [];

    const likelyCauses = Array.isArray(d.otherPlausibleCauses)
      ? d.otherPlausibleCauses
      : Array.isArray(d.visibleEvidence)
      ? d.visibleEvidence
      : Array.isArray(d.likely_causes)
      ? d.likely_causes
      : [];

    const preventiveMeasures = Array.isArray(d.preventionAdvice)
      ? d.preventionAdvice
      : Array.isArray(d.preventive_measures)
      ? d.preventive_measures
      : [];

    const normalized: AIDiagnosisResponse = {
      diagnosis: d.primaryIssue || d.diagnosis || 'General Canopy Stress Assessment',
      confidence: confLevel,
      likely_causes: likelyCauses,
      treatment_steps: treatmentSteps,
      preventive_measures: preventiveMeasures,
      follow_up: d.monitoringGuidance || d.follow_up || 'Monitor foliage and soil moisture weekly.',
      disclaimer: d.disclaimer || 'AI-assisted screening only; consult a certified arborist for structural hazards.',
      model: data?.model || 'gemini-flash-via-plant-intelligence',
      ai_powered: true,
    };

    return { data: normalized, error: null };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error calling AI diagnosis';
    console.error('[TreeDoctor] runAIDiagnosis error:', msg);
    return { data: null, error: new Error(msg) };
  }
}
