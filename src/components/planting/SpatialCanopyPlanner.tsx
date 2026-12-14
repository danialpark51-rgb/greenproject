import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '../common/Card';
import { Button } from '../common/Button';
import { Badge } from '../common/Badge';
import { SPECIES_CATALOG } from '../../data/speciesCatalog';
import { savePlantingPlan, fetchPlantingPlans } from '../../services/plantingIntelligenceService';
import { DbPlantingPlan, PlantSpecies } from '../../types/planting';
import {
  TreeDeciduous,
  Layers,
  Sparkles,
  Maximize2,
  Compass,
  Droplets,
  Sun,
  ShieldAlert,
  Calendar,
  Save,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Info,
  ChevronRight,
  Printer,
  History,
  Sprout,
  ArrowRight,
  Loader2,
  Building2
} from 'lucide-react';

export interface SpatialCanopyPlan {
  siteName: string;
  locationName: string;
  totalAreaSqm: number;
  widthM: number;
  lengthM: number;
  landType: string;
  targetCanopyPct: number;
  primaryObjective: string;
  soilType: string;
  sunlight: string;
  waterAvailability: string;
  constraints: string[];

  // Computed Outputs
  overallStrategy: string;
  effectiveCanopyCoverPct: number;
  estimatedTreesCount: number;
  estimatedShrubsCount: number;
  yearsToCanopyClosure: number;
  biodiversityScore: number;
  climateSuitabilityScore: number;
  carbonSequestrationKgYear: number;
  stormwaterInterceptionLitersYear: number;
  coolingImpactC: number;

  // Layer breakdown
  layers: {
    overstory: { species: PlantSpecies; count: number; spacingM: number; matureHeightM: number; matureSpreadM: number; role: string }[];
    midstory: { species: PlantSpecies; count: number; spacingM: number; matureHeightM: number; matureSpreadM: number; role: string }[];
    shrubBuffer: { species: PlantSpecies; count: number; spacingM: number; matureHeightM: number; matureSpreadM: number; role: string }[];
    groundCover: { name: string; coverageSqm: number; mulchType: string; notes: string };
  };

  // Spatial coordinates for 2D visualization
  spatialGrid: Array<{
    id: string;
    x: number;
    y: number;
    radiusM: number;
    speciesName: string;
    scientificName: string;
    layer: 'overstory' | 'midstory' | 'shrub';
    color: string;
  }>;

  risksAndLimitations: string[];
  maintenanceTimeline: Array<{ period: string; tasks: string[] }>;
  generatedAt: string;
}

export const SpatialCanopyPlanner: React.FC = () => {
  const { user } = useAuth();
  const [activeView, setActiveView] = useState<'planner' | 'history'>('planner');

  // Input Form State
  const [siteName, setSiteName] = useState('Maplewood Community Green');
  const [locationName, setLocationName] = useState('Minneapolis Urban Canopy Sector');
  const [areaUnit, setAreaUnit] = useState<'sqm' | 'sqft' | 'acres' | 'hectares'>('sqm');
  const [rawAreaValue, setRawAreaValue] = useState<number>(450);
  const [dimensionsSpecified, setDimensionsSpecified] = useState(true);
  const [widthM, setWidthM] = useState<number>(15);
  const [lengthM, setLengthM] = useState<number>(30);

  const [landType, setLandType] = useState('Urban Park / Municipal Verge');
  const [soilType, setSoilType] = useState('Loam');
  const [soilCondition, setSoilCondition] = useState('Well Drained');
  const [sunlight, setSunlight] = useState<'Full Sun' | 'Partial Shade' | 'Full Shade'>('Full Sun');
  const [waterAvailability, setWaterAvailability] = useState('Automated Irrigation');
  const [targetCanopyPct, setTargetCanopyPct] = useState<number>(75);
  const [primaryObjective, setPrimaryObjective] = useState('Biodiversity & Native Wildlife');
  const [treePreference, setTreePreference] = useState('Native Keystone Hardwoods');
  const [constraints, setConstraints] = useState<string[]>([]);

  // Generation & Results State
  const [isGenerating, setIsGenerating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [generatedPlan, setGeneratedPlan] = useState<SpatialCanopyPlan | null>(null);

  // Saving State
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingReload, setPendingReload] = useState(false);
  const [savedPlans, setSavedPlans] = useState<DbPlantingPlan[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Load saved plans
  useEffect(() => {
    loadSavedHistory();
  }, [user]);

  useEffect(() => {
    if (pendingReload && activeView === 'planner') {
      setPendingReload(false);
      handleGeneratePlan();
    }
  }, [pendingReload, activeView]);

  const loadSavedHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetchPlantingPlans(user?.id);
      setSavedPlans(res.data);
    } catch {
      // handled
    } finally {
      setLoadingHistory(false);
    }
  };

  // Convert area to square meters
  const computeAreaInSqm = (): number => {
    if (dimensionsSpecified && widthM > 0 && lengthM > 0) {
      return Math.round(widthM * lengthM);
    }
    switch (areaUnit) {
      case 'sqft':
        return Math.round(rawAreaValue * 0.092903);
      case 'acres':
        return Math.round(rawAreaValue * 4046.86);
      case 'hectares':
        return Math.round(rawAreaValue * 10000);
      default:
        return Math.round(rawAreaValue);
    }
  };

  // Handle constraints toggle
  const toggleConstraint = (c: string) => {
    setConstraints(prev =>
      prev.includes(c) ? prev.filter(item => item !== c) : [...prev, c]
    );
  };

  // GENERATE CANOPY PLAN FUNCTION
  const handleGeneratePlan = () => {
    setValidationError(null);
    if (!siteName.trim()) {
      setValidationError('Please specify a valid site or project name.');
      return;
    }
    const computedArea = computeAreaInSqm();
    if (computedArea < 10) {
      setValidationError('Site area must be at least 10 square meters to produce a viable canopy plan.');
      return;
    }

    setIsGenerating(true);

    // Deterministic Spatial Botanical Modeling
    setTimeout(() => {
      try {
        const areaSqm = computedArea;
        const effectiveWidth = dimensionsSpecified ? widthM : Math.round(Math.sqrt(areaSqm));
        const effectiveLength = dimensionsSpecified ? lengthM : Math.round(areaSqm / Math.max(1, effectiveWidth));

        // Filter suitable species from SPECIES_CATALOG
        const overstoryCandidates = SPECIES_CATALOG.filter(
          s => s.canopyLayer === 'Overstory Canopy' && (s.sunlightRequirement === sunlight || s.sunlightRequirement === 'Any')
        );
        const midstoryCandidates = SPECIES_CATALOG.filter(
          s => s.canopyLayer === 'Sub-canopy Understory'
        );
        const shrubCandidates = SPECIES_CATALOG.filter(
          s => s.canopyLayer === 'Shrub Layer'
        );

        // Fallbacks if filtered is sparse
        const overstorySpecies = overstoryCandidates.length > 0 ? overstoryCandidates.slice(0, 3) : SPECIES_CATALOG.slice(0, 3);
        const midstorySpecies = midstoryCandidates.length > 0 ? midstoryCandidates.slice(0, 2) : SPECIES_CATALOG.slice(3, 5);
        const shrubSpecies = shrubCandidates.length > 0 ? shrubCandidates.slice(0, 2) : SPECIES_CATALOG.slice(5, 7);

        // Density & Counts calculation based on target canopy & area
        // Standard canopy spread: ~8m diameter = ~50 sqm per mature canopy tree
        const targetCanopySqm = (areaSqm * targetCanopyPct) / 100;
        const avgCanopyTreeArea = 55; // sqm per mature overstory tree with overlap
        const targetOverstoryCount = Math.max(1, Math.round(targetCanopySqm / avgCanopyTreeArea));
        const targetMidstoryCount = Math.max(2, Math.round(targetOverstoryCount * 1.5));
        const targetShrubCount = Math.max(3, Math.round(targetOverstoryCount * 2.5));

        const effectiveCanopyCoverPct = Math.min(95, Math.round((targetOverstoryCount * avgCanopyTreeArea * 0.85) / areaSqm * 100));

        // Layers breakdown
        const overstoryAlloc = overstorySpecies.map((sp, idx) => ({
          species: sp,
          count: Math.max(1, Math.round(targetOverstoryCount / overstorySpecies.length) + (idx === 0 ? targetOverstoryCount % overstorySpecies.length : 0)),
          spacingM: sp.recommendedSpacingM || 7.5,
          matureHeightM: sp.matureHeightM || 22,
          matureSpreadM: sp.matureSpreadM || 10,
          role: idx === 0 ? 'Primary Keystone Shade Provider' : 'Thermal Buffer & Habitat Structure'
        }));

        const midstoryAlloc = midstorySpecies.map((sp, idx) => ({
          species: sp,
          count: Math.max(1, Math.round(targetMidstoryCount / midstorySpecies.length)),
          spacingM: sp.recommendedSpacingM || 4.5,
          matureHeightM: sp.matureHeightM || 10,
          matureSpreadM: sp.matureSpreadM || 5,
          role: 'Sub-canopy Infiltration & Pollinator Nectar'
        }));

        const shrubAlloc = shrubSpecies.map((sp, idx) => ({
          species: sp,
          count: Math.max(2, Math.round(targetShrubCount / shrubSpecies.length)),
          spacingM: sp.recommendedSpacingM || 2.5,
          matureHeightM: sp.matureHeightM || 3.5,
          matureSpreadM: sp.matureSpreadM || 3,
          role: 'Perimeter Windbreak & Ground Erosion Control'
        }));

        // Generate 2D spatial arrangement coordinates
        const spatialGrid: SpatialCanopyPlan['spatialGrid'] = [];
        let itemIndex = 0;

        // Position Overstory Trees (Staggered Grid)
        const cols = Math.max(1, Math.ceil(Math.sqrt(targetOverstoryCount)));
        const rows = Math.max(1, Math.ceil(targetOverstoryCount / cols));
        const stepX = effectiveWidth / (cols + 1);
        const stepY = effectiveLength / (rows + 1);

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (spatialGrid.length >= targetOverstoryCount) break;
            const sp = overstoryAlloc[spatialGrid.length % overstoryAlloc.length].species;
            const jitterX = (Math.random() - 0.5) * (stepX * 0.3);
            const jitterY = (Math.random() - 0.5) * (stepY * 0.3);
            spatialGrid.push({
              id: `tree-over-${itemIndex++}`,
              x: Math.round(stepX * (c + 1) + jitterX),
              y: Math.round(stepY * (r + 1) + jitterY),
              radiusM: (sp.matureSpreadM || 9) / 2,
              speciesName: sp.commonName,
              scientificName: sp.scientificName,
              layer: 'overstory',
              color: '#166534' // forest-800
            });
          }
        }

        // Position Midstory Trees in interstitial spaces
        for (let i = 0; i < targetMidstoryCount; i++) {
          const sp = midstoryAlloc[i % midstoryAlloc.length].species;
          const x = Math.round(Math.random() * (effectiveWidth * 0.8) + effectiveWidth * 0.1);
          const y = Math.round(Math.random() * (effectiveLength * 0.8) + effectiveLength * 0.1);
          spatialGrid.push({
            id: `tree-mid-${itemIndex++}`,
            x,
            y,
            radiusM: (sp.matureSpreadM || 5) / 2,
            speciesName: sp.commonName,
            scientificName: sp.scientificName,
            layer: 'midstory',
            color: '#15803d' // forest-700
          });
        }

        // Position Shrub Buffer on margins / edges
        for (let i = 0; i < targetShrubCount; i++) {
          const sp = shrubAlloc[i % shrubAlloc.length].species;
          // Place around perimeter border
          const isHorizontal = i % 2 === 0;
          const x = isHorizontal ? Math.round(Math.random() * effectiveWidth) : (i % 4 === 1 ? 1.5 : effectiveWidth - 1.5);
          const y = isHorizontal ? (i % 4 === 0 ? 1.5 : effectiveLength - 1.5) : Math.round(Math.random() * effectiveLength);
          spatialGrid.push({
            id: `shrub-${itemIndex++}`,
            x,
            y,
            radiusM: (sp.matureSpreadM || 3) / 2,
            speciesName: sp.commonName,
            scientificName: sp.scientificName,
            layer: 'shrub',
            color: '#22c55e' // emerald-500
          });
        }

        // Environmental Metrics calculations
        const totalAnnualCarbonKg = Math.round(
          overstoryAlloc.reduce((acc, curr) => acc + (curr.species.carbonKgPerYear || 22) * curr.count, 0) +
          midstoryAlloc.reduce((acc, curr) => acc + (curr.species.carbonKgPerYear || 12) * curr.count, 0)
        );

        const totalStormwaterLiters = Math.round(areaSqm * 420 * (effectiveCanopyCoverPct / 100));
        const coolingImpactC = Math.min(4.5, +(2.2 + (effectiveCanopyCoverPct / 100) * 1.8).toFixed(1));

        // Risks & Constraints Analysis
        const risks: string[] = [];
        if (constraints.includes('Overhead Power Lines (<8m height limit)')) {
          risks.push('Overhead power line constraint detected: Overstory trees must be positioned outside the 8-meter utility easement corridor.');
        }
        if (constraints.includes('Underground Pipes / Cables')) {
          risks.push('Underground utility infrastructure flagged: Avoid deep taproot species in north-eastern quadrant; use shallow root barriers.');
        }
        if (soilCondition === 'Compacted / Poor') {
          risks.push('Subsoil compaction may impede lateral root elongation in early establishment years. Deep pneumatic decompaction advised.');
        }
        if (waterAvailability === 'Rainfall Only') {
          risks.push('Rainfall-only regime will prolong canopy closure by 1.5-2 years. Supplemental tree gator irrigation bags recommended for Year 1.');
        }
        if (risks.length === 0) {
          risks.push('Optimal site conditions: Standard biennial pruning and routine mulch replenishing will ensure 90%+ survival.');
        }

        // Maintenance schedule
        const maintenanceTimeline = [
          {
            period: 'Year 1: Establishment & Root Anchorage',
            tasks: [
              'Water 25-35 liters weekly per caliper inch during high-heat months (June-August).',
              'Maintain a 3-inch organic woodchip mulch ring, keeping root collar exposed.',
              'Stake large overstory saplings against prevailing wind shear; inspect ties monthly.'
            ]
          },
          {
            period: 'Years 2-3: Structural Form & Lateral Spread',
            tasks: [
              'Conduct dormant season structural formative pruning to develop a single dominant central leader.',
              'Incorporate mycorrhizal compost tea inoculants around outer drip line.',
              'Assess sub-canopy shade tolerance as overstory crowns expand.'
            ]
          },
          {
            period: 'Years 4-10: Mature Canopy Closure & Self-Sustaining Biome',
            tasks: [
              'Achieve targeted 75%+ contiguous canopy closure.',
              'Naturally self-mulching leaf litter layer replaces artificial compost inputs.',
              'Periodic deadwood clearance and canopy health assessments using Greenverse Drone & Sensor suite.'
            ]
          }
        ];

        const plan: SpatialCanopyPlan = {
          siteName,
          locationName,
          totalAreaSqm: areaSqm,
          widthM: effectiveWidth,
          lengthM: effectiveLength,
          landType,
          targetCanopyPct,
          primaryObjective,
          soilType,
          sunlight,
          waterAvailability,
          constraints,
          overallStrategy: `Multi-Tier Stratified Micro-Forest (${treePreference})`,
          effectiveCanopyCoverPct,
          estimatedTreesCount: targetOverstoryCount + targetMidstoryCount,
          estimatedShrubsCount: targetShrubCount,
          yearsToCanopyClosure: Math.max(5, Math.round(11 - (targetCanopyPct / 25))),
          biodiversityScore: Math.min(96, 78 + (overstorySpecies.length + midstorySpecies.length + shrubSpecies.length) * 3),
          climateSuitabilityScore: soilType === 'Loam' ? 94 : 86,
          carbonSequestrationKgYear: totalAnnualCarbonKg,
          stormwaterInterceptionLitersYear: totalStormwaterLiters,
          coolingImpactC,
          layers: {
            overstory: overstoryAlloc,
            midstory: midstoryAlloc,
            shrubBuffer: shrubAlloc,
            groundCover: {
              name: 'Native Woodland Forbs, Wild Ferns & Composted Wood Mulch',
              coverageSqm: Math.round(areaSqm * 0.45),
              mulchType: 'Arborist Hardwood Woodchips (10cm layer)',
              notes: 'Prevents evaporative moisture loss, regulates subterranean root temperature, and suppresses invasive broadleaf weeds.'
            }
          },
          spatialGrid,
          risksAndLimitations: risks,
          maintenanceTimeline,
          generatedAt: new Date().toISOString()
        };

        setGeneratedPlan(plan);
      } catch (err: any) {
        setValidationError(err.message || 'Error occurred while calculating spatial canopy layout.');
      } finally {
        setIsGenerating(false);
      }
    }, 450);
  };

  // SAVE PLAN TO SUPABASE
  const handleSavePlan = async () => {
    if (!generatedPlan) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const dbPayload: Partial<DbPlantingPlan> = {
        plan_name: generatedPlan.siteName,
        location_name: generatedPlan.locationName,
        total_area_sqm: generatedPlan.totalAreaSqm,
        total_plants: generatedPlan.estimatedTreesCount + generatedPlan.estimatedShrubsCount,
        layout_type: generatedPlan.overallStrategy,
        biodiversity_score: generatedPlan.biodiversityScore,
        climate_suitability_score: generatedPlan.climateSuitabilityScore,
        risk_score: 18.0,
        selected_species: [
          ...generatedPlan.layers.overstory.map(o => ({ layer: 'overstory', name: o.species.commonName, count: o.count })),
          ...generatedPlan.layers.midstory.map(m => ({ layer: 'midstory', name: m.species.commonName, count: m.count })),
          ...generatedPlan.layers.shrubBuffer.map(s => ({ layer: 'shrub', name: s.species.commonName, count: s.count }))
        ],
        status: 'active'
      };

      const res = await savePlantingPlan(dbPayload, user?.id);
      if (res.data) {
        setSaveSuccess(true);
        loadSavedHistory();
        setTimeout(() => setSaveSuccess(false), 2000);
      } else {
        setSaveError(res.error?.message || 'Unable to save canopy plan.');
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to save canopy plan.');
    } finally {
      setIsSaving(false);
    }
  };

  // RELOAD A SAVED PLAN
  const handleReloadSaved = (plan: DbPlantingPlan) => {
    setDimensionsSpecified(true);
    setSiteName(plan.plan_name);
    setLocationName(plan.location_name);
    setRawAreaValue(plan.total_area_sqm);
    setWidthM(Math.round(Math.sqrt(plan.total_area_sqm)));
    setLengthM(Math.round(Math.sqrt(plan.total_area_sqm)));
    setActiveView('planner');
    setPendingReload(true);
  };

  return (
    <div className="space-y-6">
      {/* Feature Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-white border border-slate-200 rounded-2xl shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-forest-100 text-forest-800">
              <TreeDeciduous className="w-5 h-5 text-forest-700" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                Spatial Canopy Planning & Zone Architect
                <Badge variant="emerald" size="sm">Deterministic Engine</Badge>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Calculate multi-stratum canopy coverage, tree density, 2D spatial arrangement, and ecological closure milestones.
              </p>
            </div>
          </div>
        </div>

        {/* View Switcher */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex rounded-xl bg-slate-100 p-1 text-xs">
            <button
              onClick={() => setActiveView('planner')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                activeView === 'planner'
                  ? 'bg-white text-forest-900 shadow-sm border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Canopy Generator
            </button>
            <button
              onClick={() => {
                setActiveView('history');
                loadSavedHistory();
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                activeView === 'history'
                  ? 'bg-white text-forest-900 shadow-sm border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Saved Plans ({savedPlans.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* VIEW 1: SAVED HISTORY */}
      {activeView === 'history' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Previously Generated & Saved Canopy Plans</CardTitle>
              <CardDescription>Review, reload, and modify your persistent spatial planting plans.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {loadingHistory ? (
              <div className="py-12 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-forest-600" />
                <span>Loading saved plans...</span>
              </div>
            ) : savedPlans.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <TreeDeciduous className="w-8 h-8 mx-auto text-slate-300" />
                <p className="text-xs font-semibold text-slate-700">No saved canopy plans yet</p>
                <p className="text-xs text-slate-400">Generate your first site plan in the generator to save it here.</p>
                <Button variant="primary" size="sm" onClick={() => setActiveView('planner')}>
                  Go to Canopy Generator
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {savedPlans.map(sp => (
                  <div key={sp.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{sp.plan_name}</span>
                        <Badge variant="forest" size="sm">{sp.layout_type}</Badge>
                      </div>
                      <p className="text-xs text-slate-500 flex items-center gap-2">
                        <span>{sp.location_name}</span>
                        <span>·</span>
                        <span>{sp.total_area_sqm} m² Area</span>
                        <span>·</span>
                        <span>{sp.total_plants} Total Plants</span>
                        <span>·</span>
                        <span>Biodiversity: {sp.biodiversity_score}/100</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleReloadSaved(sp)}
                        icon={<RotateCcw className="w-3.5 h-3.5" />}
                        className="text-xs"
                      >
                        Reload & Modify
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* VIEW 2: PLANNER INPUT FORM & RESULTS */}
      {activeView === 'planner' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT 5 COLS: INPUT PARAMETERS FORM */}
          <div className="lg:col-span-5 space-y-4">
            <Card className="shadow-sm border-slate-200">
              <CardHeader className="border-b border-slate-100 pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Maximize2 className="w-4 h-4 text-forest-700" />
                  Site Parameters & Canopy Targets
                </CardTitle>
                <CardDescription className="text-xs">
                  Provide site boundary metrics and planting goals.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4 pt-4 text-xs">
                {validationError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2 text-xs">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{validationError}</span>
                  </div>
                )}

                {/* 1. Identity */}
                <div className="space-y-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Site / Project Name *</label>
                    <input
                      type="text"
                      value={siteName}
                      onChange={e => setSiteName(e.target.value)}
                      placeholder="e.g. Oakridge Park Forest Corridor"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-forest-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Location / Biome Region *</label>
                    <input
                      type="text"
                      value={locationName}
                      onChange={e => setLocationName(e.target.value)}
                      placeholder="e.g. King County Riparian Watershed"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-forest-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* 2. Dimensions & Area */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">Dimensions & Area</span>
                    <button
                      type="button"
                      onClick={() => setDimensionsSpecified(!dimensionsSpecified)}
                      className="text-xs text-forest-700 font-medium hover:underline"
                    >
                      {dimensionsSpecified ? 'Switch to Total Area Only' : 'Specify Length & Width'}
                    </button>
                  </div>

                  {dimensionsSpecified ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-600 mb-1">Width (meters)</label>
                        <input
                          type="number"
                          min={2}
                          max={500}
                          value={widthM}
                          onChange={e => setWidthM(Math.max(1, Number(e.target.value)))}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 mb-1">Length (meters)</label>
                        <input
                          type="number"
                          min={2}
                          max={500}
                          value={lengthM}
                          onChange={e => setLengthM(Math.max(1, Number(e.target.value)))}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div className="col-span-2 text-[11px] text-slate-500">
                        Computed plot area: <strong className="text-slate-800">{widthM * lengthM} m²</strong> ({(widthM * lengthM * 10.7639).toFixed(0)} sq ft)
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-600 mb-1">Total Plot Area</label>
                        <input
                          type="number"
                          min={10}
                          value={rawAreaValue}
                          onChange={e => setRawAreaValue(Math.max(1, Number(e.target.value)))}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 mb-1">Area Unit</label>
                        <select
                          value={areaUnit}
                          onChange={e => setAreaUnit(e.target.value as any)}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        >
                          <option value="sqm">Square Meters (m²)</option>
                          <option value="sqft">Square Feet (ft²)</option>
                          <option value="acres">Acres</option>
                          <option value="hectares">Hectares</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Land Type & Objective */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Land Topology</label>
                    <select
                      value={landType}
                      onChange={e => setLandType(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="Urban Park / Municipal Verge">Urban Park / Verge</option>
                      <option value="Riparian Buffer Corridor">Riparian Buffer</option>
                      <option value="Agroforestry / Farmland Edge">Agroforestry Edge</option>
                      <option value="School / University Campus">School / Campus</option>
                      <option value="Residential Neighborhood">Residential Yard</option>
                      <option value="Degraded / Brownfield">Degraded Lot</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Primary Objective</label>
                    <select
                      value={primaryObjective}
                      onChange={e => setPrimaryObjective(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="Biodiversity & Native Wildlife">Biodiversity & Wildlife</option>
                      <option value="Heat Island Mitigation & Shade">Shade & Heat Relief</option>
                      <option value="Maximum Carbon Sequestration">Carbon Sequestration</option>
                      <option value="Stormwater Infiltration">Stormwater Defense</option>
                      <option value="Edible Agroforestry Forest">Edible Food Forest</option>
                    </select>
                  </div>
                </div>

                {/* 4. Sunlight & Soil */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Sunlight Exposure</label>
                    <select
                      value={sunlight}
                      onChange={e => setSunlight(e.target.value as any)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="Full Sun">Full Sun (6+ hrs)</option>
                      <option value="Partial Shade">Partial Shade (3-6 hrs)</option>
                      <option value="Full Shade">Full Shade (&lt;3 hrs)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Soil Texture</label>
                    <select
                      value={soilType}
                      onChange={e => setSoilType(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                    >
                      <option value="Loam">Loam (Optimal)</option>
                      <option value="Clay">Clay (Slow Draining)</option>
                      <option value="Sandy">Sandy (Rapid Drainage)</option>
                      <option value="Silty">Silt / Alluvial</option>
                      <option value="Rocky">Rocky / Gravelly</option>
                    </select>
                  </div>
                </div>

                {/* 5. Target Canopy Slider */}
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="font-semibold text-slate-700">Target Canopy Coverage</label>
                    <span className="font-bold text-forest-700">{targetCanopyPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={25}
                    max={95}
                    step={5}
                    value={targetCanopyPct}
                    onChange={e => setTargetCanopyPct(Number(e.target.value))}
                    className="w-full accent-forest-700 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-400 mt-1">
                    <span>Open Park (30%)</span>
                    <span>Standard Woodland (60%)</span>
                    <span>Dense Miyawaki (90%)</span>
                  </div>
                </div>

                {/* 6. Constraints */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Site Constraints (Optional)</label>
                  <div className="space-y-1.5">
                    {[
                      'Overhead Power Lines (<8m height limit)',
                      'Underground Pipes / Cables',
                      'Pavement Setback (<3m proximity)',
                      'High Wind Exposure',
                      'High Pedestrian Traffic'
                    ].map(c => (
                      <label key={c} className="flex items-center gap-2 text-slate-600 hover:text-slate-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={constraints.includes(c)}
                          onChange={() => toggleConstraint(c)}
                          className="rounded text-forest-700 focus:ring-forest-600"
                        />
                        <span>{c}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </CardContent>

              {/* GENERATE PLAN SUBMISSION BUTTON */}
              <CardFooter className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleGeneratePlan}
                  disabled={isGenerating}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-forest-800 text-white font-bold text-sm shadow-md hover:bg-forest-900 active:scale-[0.99] transition-all disabled:opacity-50"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-lime-400" />
                      <span>Computing Spatial Canopy Geometry...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-lime-400" />
                      <span>Generate Canopy Plan</span>
                    </>
                  )}
                </button>
              </CardFooter>
            </Card>
          </div>

          {/* RIGHT 7 COLS: GENERATED PLAN OUTPUT & VISUALIZATION */}
          <div className="lg:col-span-7 space-y-4">
            {!generatedPlan ? (
              <Card className="border-dashed border-2 border-slate-200 p-12 text-center text-slate-400 flex flex-col items-center justify-center min-h-[480px]">
                <div className="w-16 h-16 rounded-2xl bg-forest-50 text-forest-700 flex items-center justify-center mb-4">
                  <TreeDeciduous className="w-8 h-8" />
                </div>
                <h3 className="text-base font-bold text-slate-700 mb-1">Spatial Canopy Layout Ready</h3>
                <p className="text-xs text-slate-500 max-w-sm mb-4">
                  Configure site metrics on the left and click <strong>Generate Canopy Plan</strong> to view multi-tier strata, tree density, 2D spatial arrangement, and carbon metrics.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleGeneratePlan}
                  icon={<Sparkles className="w-3.5 h-3.5 text-lime-600" />}
                >
                  Generate Demonstration Plan
                </Button>
              </Card>
            ) : (
              <div className="space-y-4 animate-in fade-in duration-300">
                {/* 1. Header & Quick Actions */}
                <Card className="border-forest-200 bg-gradient-to-r from-forest-50/70 to-emerald-50/50">
                  <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs uppercase font-mono font-bold tracking-wider text-forest-700">Generated Canopy Plan</span>
                        <Badge variant="emerald" size="sm">Ready to Deploy</Badge>
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 mt-0.5">{generatedPlan.siteName}</h3>
                      <p className="text-xs text-slate-500">
                        {generatedPlan.totalAreaSqm} m² ({generatedPlan.widthM}m × {generatedPlan.lengthM}m) · {generatedPlan.overallStrategy}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => window.print()}
                        icon={<Printer className="w-3.5 h-3.5" />}
                        className="text-xs bg-white"
                      >
                        Print
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={handleSavePlan}
                        disabled={isSaving}
                        icon={isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 text-lime-300" />}
                        className="text-xs bg-forest-800 hover:bg-forest-900"
                      >
                        {saveSuccess ? 'Saved!' : 'Save Plan'}
                      </Button>
                    </div>
                  </div>
                  {saveError && (
                    <div className="mx-4 mb-4 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{saveError}</span>
                    </div>
                  )}
                </Card>

                {/* 2. Key Metrics Summary Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
                    <span className="text-slate-500 text-[11px] block">Effective Canopy</span>
                    <span className="text-lg font-bold text-forest-900 mt-0.5 block">{generatedPlan.effectiveCanopyCoverPct}%</span>
                    <span className="text-[10px] text-emerald-600 font-medium">Target: {generatedPlan.targetCanopyPct}%</span>
                  </div>
                  <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
                    <span className="text-slate-500 text-[11px] block">Total Trees & Shrubs</span>
                    <span className="text-lg font-bold text-slate-900 mt-0.5 block">
                      {generatedPlan.estimatedTreesCount + generatedPlan.estimatedShrubsCount}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">{generatedPlan.estimatedTreesCount} Trees · {generatedPlan.estimatedShrubsCount} Shrubs</span>
                  </div>
                  <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
                    <span className="text-slate-500 text-[11px] block">Closure Horizon</span>
                    <span className="text-lg font-bold text-forest-800 mt-0.5 block">{generatedPlan.yearsToCanopyClosure} Years</span>
                    <span className="text-[10px] text-slate-500 font-medium">Mature Crown Synergy</span>
                  </div>
                  <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
                    <span className="text-slate-500 text-[11px] block">Carbon Sequestration</span>
                    <span className="text-lg font-bold text-emerald-700 mt-0.5 block">{generatedPlan.carbonSequestrationKgYear.toLocaleString()} kg/yr</span>
                    <span className="text-[10px] text-slate-500 font-medium">~{(generatedPlan.carbonSequestrationKgYear / 1000).toFixed(1)} MT CO₂/yr</span>
                  </div>
                </div>

                {/* 3. 2D Interactive Spatial Layout Canvas */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle className="text-sm flex items-center gap-2">
                          <Layers className="w-4 h-4 text-forest-700" />
                          2D Spatial Strata Layout ({generatedPlan.widthM}m × {generatedPlan.lengthM}m)
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Visual arrangement of mature crown radii and buffer layers.
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-forest-800 inline-block" /> Overstory Canopy</span>
                        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-forest-600 inline-block" /> Midstory Sub-Canopy</span>
                        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Shrub Buffer</span>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-2">
                    <div className="w-full bg-sage-50/50 border border-sage-200 rounded-xl p-3 overflow-hidden relative">
                      <svg
                        viewBox={`0 0 ${Math.max(300, generatedPlan.widthM * 10)} ${Math.max(200, generatedPlan.lengthM * 10)}`}
                        className="w-full h-auto max-h-[340px] rounded-lg shadow-inner bg-sage-100/40"
                      >
                        {/* Grid lines */}
                        <defs>
                          <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#cbd5e1" strokeWidth="0.5" />
                          </pattern>
                        </defs>
                        <rect width="100%" height="100%" fill="url(#grid)" />

                        {/* Perimeter Fence Line */}
                        <rect
                          x="2"
                          y="2"
                          width={Math.max(300, generatedPlan.widthM * 10) - 4}
                          height={Math.max(200, generatedPlan.lengthM * 10) - 4}
                          fill="none"
                          stroke="#94a3b8"
                          strokeWidth="1.5"
                          strokeDasharray="4 2"
                        />

                        {/* Tree & Shrub Circles */}
                        {generatedPlan.spatialGrid.map(item => {
                          const scale = 10; // 1 meter = 10 svg units
                          const cx = (item.x / generatedPlan.widthM) * (Math.max(300, generatedPlan.widthM * 10) - 20) + 10;
                          const cy = (item.y / generatedPlan.lengthM) * (Math.max(200, generatedPlan.lengthM * 10) - 20) + 10;
                          const r = Math.max(8, item.radiusM * scale * 0.7);

                          return (
                            <g key={item.id} className="cursor-pointer group">
                              {/* Canopy spread radius circle */}
                              <circle
                                cx={cx}
                                cy={cy}
                                r={r}
                                fill={item.color}
                                fillOpacity={item.layer === 'overstory' ? 0.35 : item.layer === 'midstory' ? 0.45 : 0.6}
                                stroke={item.color}
                                strokeWidth="1.5"
                              />
                              {/* Trunk center point */}
                              <circle
                                cx={cx}
                                cy={cy}
                                r={item.layer === 'overstory' ? 3.5 : 2.5}
                                fill="#ffffff"
                                stroke={item.color}
                                strokeWidth="1"
                              />
                              <title>{`${item.speciesName} (${item.scientificName})\nLayer: ${item.layer}\nSpread: ${item.radiusM * 2}m`}</title>
                            </g>
                          );
                        })}
                      </svg>
                      <div className="flex justify-between items-center text-[10px] text-slate-400 mt-2 px-1">
                        <span>Boundary: {generatedPlan.widthM}m East-West</span>
                        <span>Boundary: {generatedPlan.lengthM}m North-South</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* 4. Species Strata Allocation */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Species Allocation by Ecological Stratum</CardTitle>
                    <CardDescription className="text-xs">Botanical selections calibrated for site sunlight, soil, and crown architecture.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-2 text-xs">
                    {/* Layer 1: Overstory */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                        <span className="font-bold text-forest-900 flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-full bg-forest-800" />
                          Overstory Canopy (Upper Dominant Tier)
                        </span>
                        <span className="text-[11px] text-slate-500 font-medium">Spacing: 7.5 - 10m</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {generatedPlan.layers.overstory.map((item, idx) => (
                          <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                            <div className="flex items-baseline justify-between">
                              <span className="font-bold text-slate-900">{item.species.commonName}</span>
                              <Badge variant="forest" size="sm">{item.count} Trees</Badge>
                            </div>
                            <p className="text-[11px] text-slate-500 italic">{item.species.scientificName}</p>
                            <p className="text-[11px] text-slate-600">{item.role}</p>
                            <div className="text-[10px] text-forest-700 font-mono">
                              Height: {item.matureHeightM}m · Spread: {item.matureSpreadM}m
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Layer 2: Midstory */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                        <span className="font-bold text-forest-800 flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-full bg-forest-600" />
                          Sub-Canopy & Understory Trees
                        </span>
                        <span className="text-[11px] text-slate-500 font-medium">Spacing: 4 - 6m</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {generatedPlan.layers.midstory.map((item, idx) => (
                          <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                            <div className="flex items-baseline justify-between">
                              <span className="font-bold text-slate-900">{item.species.commonName}</span>
                              <Badge variant="lime" size="sm">{item.count} Trees</Badge>
                            </div>
                            <p className="text-[11px] text-slate-500 italic">{item.species.scientificName}</p>
                            <p className="text-[11px] text-slate-600">{item.role}</p>
                            <div className="text-[10px] text-forest-700 font-mono">
                              Height: {item.matureHeightM}m · Spread: {item.matureSpreadM}m
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Layer 3: Shrub & Margin Buffer */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                        <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                          Shrub Buffer & Marginal Windbreaks
                        </span>
                        <span className="text-[11px] text-slate-500 font-medium">Spacing: 2 - 3m</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {generatedPlan.layers.shrubBuffer.map((item, idx) => (
                          <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                            <div className="flex items-baseline justify-between">
                              <span className="font-bold text-slate-900">{item.species.commonName}</span>
                              <Badge variant="emerald" size="sm">{item.count} Shrubs</Badge>
                            </div>
                            <p className="text-[11px] text-slate-500 italic">{item.species.scientificName}</p>
                            <p className="text-[11px] text-slate-600">{item.role}</p>
                            <div className="text-[10px] text-forest-700 font-mono">
                              Height: {item.matureHeightM}m · Spread: {item.matureSpreadM}m
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* 5. Ecological Risks & Mitigation */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-amber-600" />
                      Ecological Risks & Site Constraints
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="pt-2 text-xs">
                    <ul className="space-y-2">
                      {generatedPlan.risksAndLimitations.map((risk, idx) => (
                        <li key={idx} className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-amber-900 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span>{risk}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                {/* 6. Establishment & Maintenance Schedule */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-forest-700" />
                      Establishment & Maintenance Timeline
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="pt-2 text-xs space-y-3">
                    {generatedPlan.maintenanceTimeline.map((mt, idx) => (
                      <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                        <span className="font-bold text-slate-900 text-xs block">{mt.period}</span>
                        <ul className="list-disc list-inside space-y-1 text-slate-600 text-[11px]">
                          {mt.tasks.map((t, tIdx) => (
                            <li key={tIdx}>{t}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
