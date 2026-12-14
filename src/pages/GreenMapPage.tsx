import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Project } from '../types/project';
import { fetchProjects } from '../services/projectService';
import { DbTree } from '../types/tree';
import { fetchTrees } from '../services/treeService';
import { InteractiveMap, MapMarkerItem } from '../components/map/InteractiveMap';
import { ImageUpload } from '../components/common/ImageUpload';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/common/Card';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  fetchProtectionReports,
  fetchProtectionUpdates,
  createProtectionReport,
  addProtectionUpdate
} from '../services/impactService';
import {
  TreeProtectionReport,
  TreeProtectionUpdate,
  ThreatCategory,
  ThreatSeverity,
  ThreatUrgency,
  ProtectionStatus
} from '../types/impact';
import {
  MapPin,
  Layers,
  Trees,
  ShieldAlert,
  ShieldCheck,
  PlusCircle,
  AlertTriangle,
  TreeDeciduous,
  Filter,
  CheckCircle2,
  ExternalLink,
  Satellite,
  Eye,
  SlidersHorizontal,
  QrCode,
  Calendar,
  Sparkles,
  Loader2,
  Send,
  X,
  Clock,
  MessageSquare,
  AlertCircle
} from 'lucide-react';

const THREAT_CATEGORIES: { key: ThreatCategory | 'all'; label: string }[] = [
  { key: 'all', label: 'All Threats' },
  { key: 'construction_threat', label: 'Construction & Excavation' },
  { key: 'unauthorized_cutting', label: 'Unauthorized Cutting / Felling' },
  { key: 'root_damage', label: 'Root Trenching & Soil Damage' },
  { key: 'trunk_branch_damage', label: 'Trunk / Canopy Damage' },
  { key: 'barrier_needed', label: 'Protective Barrier Needed' },
  { key: 'disease_infestation', label: 'Disease / Infestation' },
  { key: 'heritage_nomination', label: 'Heritage Tree Nomination' },
  { key: 'expert_needed', label: 'Arborist Emergency' },
];

export const GreenMapPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') || 'map';
  const [activeTab, setActiveTab] = useState<'map' | 'protection-hub' | 'my-reports'>(
    initialTab === 'protection' || initialTab === 'threats'
      ? 'protection-hub'
      : (initialTab === 'my-reports' ? 'my-reports' : 'map')
  );

  const { user, profile } = useAuth();
  const currentUserId = user?.id;
  const currentUserName = profile?.full_name || user?.email?.split('@')[0] || 'Citizen Protector';

  // Map state (powered by live Supabase tables)
  const [projectSites, setProjectSites] = useState<Project[]>([]);
  const [selectedSite, setSelectedSite] = useState<Project | null>(null);
  const [selectedTree, setSelectedTree] = useState<DbTree | null>(null);
  const [selectedReport, setSelectedReport] = useState<TreeProtectionReport | null>(null);
  const [reportUpdates, setReportUpdates] = useState<TreeProtectionUpdate[]>([]);

  const [layerFilter, setLayerFilter] = useState<'all' | 'sites' | 'trees' | 'protection'>('all');
  const [trees, setTrees] = useState<DbTree[]>([]);

  // Protection Reports state
  const [reports, setReports] = useState<TreeProtectionReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(true);
  const [selectedThreatCategory, setSelectedThreatCategory] = useState<string>('all');

  // Threat Reporting Modal
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportForm, setReportForm] = useState({
    tree_species: '',
    threat_category: 'construction_threat' as ThreatCategory,
    severity: 'high' as ThreatSeverity,
    urgency: 'routine' as ThreatUrgency,
    location_name: '',
    latitude: 44.9778,
    longitude: -93.2650,
    description: '',
    photo_url: '',
    is_heritage: false,
  });
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSuccess, setReportSuccess] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Responder status updates
  const [updateText, setUpdateText] = useState('');
  const [newStatus, setNewStatus] = useState<ProtectionStatus>('in_progress');
  const [updateLoading, setUpdateLoading] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  // Sync tab with URL
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'protection' || tabParam === 'protection-hub' || tabParam === 'threats') {
      setActiveTab('protection-hub');
    } else if (tabParam === 'my-reports') {
      setActiveTab('my-reports');
    } else if (tabParam === 'map') {
      setActiveTab('map');
    }
  }, [searchParams]);

  // Load Trees & Real Project Restoration Sites
  useEffect(() => {
    fetchTrees().then((res) => {
      setTrees(res.data.filter((t) => Number.isFinite(Number(t.latitude)) && Number.isFinite(Number(t.longitude))));
    });
    fetchProjects({ userId: currentUserId }).then((res) => {
      const mappable = (res.data || []).filter(
        (p) => Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude))
      );
      setProjectSites(mappable);
      if (mappable.length > 0 && !selectedSite && !selectedTree && !selectedReport) {
        setSelectedSite(mappable[0]);
      }
    });
  }, [currentUserId]);

  // Load updates when selectedReport changes
  useEffect(() => {
    if (!selectedReport) {
      setReportUpdates([]);
      return;
    }
    fetchProtectionUpdates(selectedReport.id).then(setReportUpdates);
  }, [selectedReport?.id]);

  // Load Protection Reports
  const loadReports = async () => {
    setLoadingReports(true);
    try {
      const data = await fetchProtectionReports(selectedThreatCategory);
      setReports(data);
      if (data.length > 0 && !selectedReport) {
        setSelectedReport(data[0]);
      }
    } catch {
      // handled
    } finally {
      setLoadingReports(false);
    }
  };

  const loadReportsRef = useRef(loadReports);
  useEffect(() => {
    loadReportsRef.current = loadReports;
  });

  // Realtime subscription for protection reports
  useEffect(() => {
    loadReports();

    if (!isSupabaseConfigured) return;
    const channel = supabase
      .channel('unified-map-protection-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tree_protection_reports' },
        () => {
          loadReportsRef.current();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tree_protection_updates' },
        () => {
          loadReportsRef.current();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedThreatCategory]);

  // Filtered Real DB Projects, Trees, & Protection Reports
  const filteredSites = projectSites.filter(p => p.status !== 'archived' && p.status !== 'rejected');
  const filteredTrees = trees;
  const filteredReports = reports;

  // Build Unified Leaflet Markers
  const mapMarkers: MapMarkerItem[] = [];

  // 1. Restoration Projects Layer (Real Database Projects)
  if (layerFilter === 'all' || layerFilter === 'sites') {
    filteredSites.forEach(site => {
      const lat = Number(site.latitude);
      const lng = Number(site.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const fundedPct = site.funding_target > 0
        ? Math.round(((site.current_funding_raised + site.pledged_amount) / site.funding_target) * 100)
        : 100;
      mapMarkers.push({
        id: `site-${site.id}`,
        lat,
        lng,
        title: site.title,
        subtitle: `${site.location_name} (${site.volunteers_registered}/${site.volunteers_needed} volunteers)`,
        score: Math.min(100, fundedPct),
        variant: 'forest',
        badge: 'Restoration Project',
        data: { type: 'site', item: site }
      });
    });
  }

  // 2. Planted Trees Layer
  if (layerFilter === 'all' || layerFilter === 'trees') {
    filteredTrees.forEach(tree => {
      const lat = Number(tree.latitude);
      const lng = Number(tree.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      mapMarkers.push({
        id: `tree-${tree.id}`,
        lat,
        lng,
        title: tree.tree_code,
        subtitle: `${tree.name || tree.species} (${tree.location_description || 'Planted'})`,
        variant: tree.health_status === 'thriving' ? 'emerald' : 'amber',
        badge: 'Tree Passport',
        data: { type: 'tree', item: tree }
      });
    });
  }

  // 3. Tree Protection & Threat Reports Layer
  if (layerFilter === 'all' || layerFilter === 'protection') {
    filteredReports.forEach(report => {
      const lat = Number(report.latitude);
      const lng = Number(report.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      mapMarkers.push({
        id: `threat-${report.id}`,
        lat,
        lng,
        title: report.tree_species || 'Threatened Canopy Tree',
        subtitle: `${report.threat_category.replace(/_/g, ' ')} (${report.severity.toUpperCase()})`,
        variant: report.severity === 'critical' ? 'rose' : report.severity === 'high' ? 'amber' : 'forest',
        badge: `Alert: ${report.status.replace(/_/g, ' ')}`,
        data: { type: 'report', item: report }
      });
    });
  }

  // Handle marker clicks
  const handleMarkerClick = (m: MapMarkerItem) => {
    if (m.data?.type === 'site') {
      setSelectedSite(m.data.item);
      setSelectedTree(null);
      setSelectedReport(null);
    } else if (m.data?.type === 'tree') {
      setSelectedTree(m.data.item);
      setSelectedSite(null);
      setSelectedReport(null);
    } else if (m.data?.type === 'report') {
      setSelectedReport(m.data.item);
      setSelectedSite(null);
      setSelectedTree(null);
    }
  };

  // Center coordinate determination
  const currentCenter: [number, number] =
    selectedReport && Number.isFinite(Number(selectedReport.latitude)) && Number.isFinite(Number(selectedReport.longitude))
      ? [Number(selectedReport.latitude), Number(selectedReport.longitude)]
      : selectedTree && Number.isFinite(Number(selectedTree.latitude)) && Number.isFinite(Number(selectedTree.longitude))
      ? [Number(selectedTree.latitude), Number(selectedTree.longitude)]
      : selectedSite && Number.isFinite(Number(selectedSite.latitude)) && Number.isFinite(Number(selectedSite.longitude))
      ? [Number(selectedSite.latitude), Number(selectedSite.longitude)]
      : [44.9778, -93.2650];

  // Submit Threat Report
  const handleCreateReport = async () => {
    if (!reportForm.tree_species || !reportForm.description) {
      setReportError('Please provide tree details and threat description.');
      return;
    }
    setReportSubmitting(true);
    setReportError(null);
    try {
      const res = await createProtectionReport({
        ...reportForm,
        photo_urls: reportForm.photo_url ? [reportForm.photo_url] : []
      }, currentUserId, currentUserName);
      if (res) {
        setReportSuccess(true);
        setTimeout(() => {
          setReportSuccess(false);
          setShowReportModal(false);
          setReportForm({
            tree_species: '',
            threat_category: 'construction_threat',
            severity: 'high',
            urgency: 'routine',
            location_name: '',
            latitude: 44.9778,
            longitude: -93.2650,
            description: '',
            photo_url: '',
            is_heritage: false
          });
          loadReports();
          setActiveTab('map');
          setLayerFilter('protection');
        }, 1200);
      }
    } catch (err: any) {
      setReportError(err?.message || 'Failed to submit protection alert.');
    } finally {
      setReportSubmitting(false);
    }
  };

  // Submit Responder Update
  const handleAddUpdate = async () => {
    if (!selectedReport || !updateText.trim()) return;
    setUpdateLoading(true);
    setUpdateError(null);
    try {
      await addProtectionUpdate(
        selectedReport.id,
        updateText.trim(),
        newStatus,
        undefined,
        currentUserName,
        currentUserId
      );
      setUpdateText('');
      loadReports();
      const updatedFeed = await fetchProtectionUpdates(selectedReport.id);
      setReportUpdates(updatedFeed);
    } catch (err: any) {
      setUpdateError(err?.message || 'Failed to post update.');
    } finally {
      setUpdateLoading(false);
    }
  };

  const handleTabChange = (tab: 'map' | 'protection-hub' | 'my-reports') => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 bg-white border border-slate-200 rounded-2xl shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-forest-100 text-forest-800">
              <MapPin className="w-5 h-5 text-forest-700" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                Green Map & Planetary Protection Network
                <Badge variant="emerald" dot>Live Telemetry</Badge>
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Unified OpenStreetMap intelligence: active tree passports, restoration corridors, and real-time canopy defense alerts.
              </p>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Main Module Sub-Navigation */}
          <div className="flex rounded-xl bg-slate-100 p-1 text-xs">
            <button
              onClick={() => handleTabChange('map')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                activeTab === 'map'
                  ? 'bg-white text-forest-900 shadow-sm border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Interactive Map</span>
            </button>
            <button
              onClick={() => handleTabChange('protection-hub')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                activeTab === 'protection-hub'
                  ? 'bg-white text-forest-900 shadow-sm border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
              <span>Canopy Defense ({reports.length})</span>
            </button>
            <button
              onClick={() => handleTabChange('my-reports')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                activeTab === 'my-reports'
                  ? 'bg-white text-forest-900 shadow-sm border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>My Reports</span>
            </button>
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={() => setShowReportModal(true)}
            icon={<PlusCircle className="w-4 h-4 text-lime-300" />}
            className="text-xs bg-rose-600 hover:bg-rose-700 shadow-sm"
          >
            Report Threat
          </Button>
        </div>
      </div>

      {/* VIEW 1: UNIFIED INTERACTIVE MAP */}
      {activeTab === 'map' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left 2 Cols: Real Leaflet Map Viewport */}
          <div className="lg:col-span-2 space-y-4">
            <Card className="overflow-hidden border-slate-200 shadow-sm">
              {/* Map Layer Toolbar */}
              <div className="p-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mr-1">
                    <Layers className="w-3.5 h-3.5 text-forest-700" />
                    Layer:
                  </span>
                  {(['all', 'sites', 'trees', 'protection'] as const).map(mode => (
                    <button
                      key={mode}
                      onClick={() => setLayerFilter(mode)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                        layerFilter === mode
                          ? 'bg-forest-800 text-white font-semibold shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {mode === 'all'
                        ? 'All Layers'
                        : mode === 'sites'
                        ? 'Restoration Sites'
                        : mode === 'trees'
                        ? 'Planted Trees'
                        : 'Threat Alerts'}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500 font-mono">
                    {mapMarkers.length} Markers on Map
                  </span>
                </div>
              </div>

              {/* Map Container */}
              <InteractiveMap
                markers={mapMarkers}
                center={currentCenter}
                zoom={11}
                height="560px"
                onMarkerClick={handleMarkerClick}
              />

              {/* Map Legend Footer */}
              <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
                <div className="flex items-center gap-4">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-forest-800" /> Restoration Site
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Thriving Tree
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-600" /> Critical Threat
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Moderate Hazard
                  </span>
                </div>
                <span className="text-slate-400">Click marker to view live telemetry</span>
              </div>
            </Card>
          </div>

          {/* Right 1 Col: Contextual Inspector Card */}
          <div className="lg:col-span-1 space-y-4">
            {selectedReport ? (
              /* Threat Report Inspector Card */
              <Card className="border-rose-200 shadow-sm">
                <CardHeader className="bg-rose-50/60 border-b border-rose-100">
                  <div className="flex items-center justify-between">
                    <Badge variant={selectedReport.severity === 'critical' ? 'rose' : 'amber'} size="sm">
                      {selectedReport.severity.toUpperCase()} THREAT
                    </Badge>
                    <span className="text-xs font-mono text-slate-400">
                      {new Date(selectedReport.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  <CardTitle className="text-base text-slate-900 mt-1">
                    {selectedReport.tree_species || 'Protected Canopy'}
                  </CardTitle>
                  <CardDescription className="text-xs flex items-center gap-1 text-slate-600">
                    <MapPin className="w-3.5 h-3.5 text-rose-600" />
                    {selectedReport.location_name || 'Mapped Location'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4 text-xs">
                  {(selectedReport.photo_urls?.[0] || (selectedReport as any).photo_url) && (
                    <div className="rounded-xl overflow-hidden border border-slate-200 aspect-video">
                      <img
                        src={selectedReport.photo_urls?.[0] || (selectedReport as any).photo_url}
                        alt="Threat Evidence"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                    <span className="font-semibold text-slate-700 block">Threat Classification</span>
                    <p className="text-slate-900 capitalize font-medium">
                      {selectedReport.threat_category.replace(/_/g, ' ')}
                    </p>
                    <p className="text-slate-600 text-[11px] mt-1">{selectedReport.description}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Reporter</span>
                      <strong className="text-slate-800">{selectedReport.reporter_name || 'Anonymous'}</strong>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Status</span>
                      <strong className="text-emerald-700 capitalize">{selectedReport.status.replace(/_/g, ' ')}</strong>
                    </div>
                  </div>

                  {selectedReport.is_heritage && (
                    <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 font-medium text-[11px] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-amber-600" />
                      Nominated Ancient Heritage Landmark
                    </div>
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-xs"
                    onClick={() => setActiveTab('protection-hub')}
                  >
                    View All Protection Updates in Hub
                  </Button>
                </CardContent>
              </Card>
            ) : selectedTree ? (
              /* Tree Passport Inspector Card */
              <Card className="border-emerald-200 shadow-sm">
                <CardHeader className="bg-emerald-50/60 border-b border-emerald-100">
                  <div className="flex items-center justify-between">
                    <Badge variant="emerald" size="sm">TREE PASSPORT</Badge>
                    <span className="font-mono text-xs text-forest-700 font-bold">{selectedTree.tree_code}</span>
                  </div>
                  <CardTitle className="text-base text-slate-900 mt-1">{selectedTree.name || selectedTree.species}</CardTitle>
                  <CardDescription className="text-xs italic text-slate-500">{selectedTree.scientific_name}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4 text-xs">
                  {selectedTree.photo_url && (
                    <div className="rounded-xl overflow-hidden border border-slate-200 aspect-video">
                      <img src={selectedTree.photo_url} alt={selectedTree.species} className="w-full h-full object-cover" />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Health Status</span>
                      <strong className="text-emerald-700 capitalize">{selectedTree.health_status}</strong>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Height</span>
                      <strong className="text-slate-800">{selectedTree.height_meters ? `${selectedTree.height_meters}m` : 'Sapling'}</strong>
                    </div>
                  </div>

                  <div className="p-3 bg-forest-900 text-white rounded-xl text-xs space-y-1">
                    <div className="text-lime-300 font-semibold flex items-center gap-1.5">
                      <QrCode className="w-3.5 h-3.5" />
                      Cryptographic Tree ID
                    </div>
                    <p className="font-mono text-[10px] text-forest-200 break-all">{selectedTree.id}</p>
                  </div>
                </CardContent>
              </Card>
            ) : selectedSite ? (
              /* Real Restoration Project Inspector Card */
              <Card className="border-forest-200 shadow-sm">
                <CardHeader className="bg-forest-50/60 border-b border-forest-100">
                  <Badge variant="forest" size="sm" className="mb-1">
                    {selectedSite.category.replace(/_/g, ' ').toUpperCase()}
                  </Badge>
                  <CardTitle className="text-base text-slate-900">{selectedSite.title}</CardTitle>
                  <CardDescription className="text-xs">{selectedSite.location_name}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4 text-xs">
                  <div>
                    <div className="flex justify-between text-xs text-slate-600 mb-1">
                      <span>Funding & Pledges</span>
                      <span className="font-semibold text-slate-900">
                        {selectedSite.currency} {(selectedSite.current_funding_raised + selectedSite.pledged_amount).toLocaleString()} / {selectedSite.funding_target.toLocaleString()}
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-forest-600 h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Math.round(((selectedSite.current_funding_raised + selectedSite.pledged_amount) / (selectedSite.funding_target || 1)) * 100))}%`
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Status</span>
                      <strong className="text-slate-800 capitalize">{selectedSite.status.replace('_', ' ')}</strong>
                    </div>
                    <div className="p-2 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Volunteers</span>
                      <strong className="text-emerald-700">
                        {selectedSite.volunteers_registered} / {selectedSite.volunteers_needed}
                      </strong>
                    </div>
                  </div>

                  <p className="text-slate-600 line-clamp-3 leading-relaxed">
                    {selectedSite.description}
                  </p>

                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => navigate(`/projects?view=detail&id=${selectedSite.id}`)}
                    icon={<ExternalLink className="w-3.5 h-3.5" />}
                    className="w-full text-xs"
                  >
                    Open Full Project Workspace
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="p-8 text-center text-slate-400">
                <p className="text-xs">Click any marker on the map to inspect telemetry.</p>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: CANOPY DEFENSE HUB & THREAT LOG */}
      {activeTab === 'protection-hub' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Filterable Reports List */}
          <div className="lg:col-span-5 space-y-4">
            <Card>
              <CardHeader className="border-b border-slate-100 pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base">Canopy Threat Incidents</CardTitle>
                    <CardDescription className="text-xs">Active protection reports across mapped sectors.</CardDescription>
                  </div>
                  <Badge variant="rose" size="sm">{reports.length} Incidents</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 pt-3">
                {/* Category filter */}
                <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
                  {THREAT_CATEGORIES.map(cat => (
                    <button
                      key={cat.key}
                      onClick={() => setSelectedThreatCategory(cat.key)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                        selectedThreatCategory === cat.key
                          ? 'bg-rose-600 text-white font-semibold'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                {loadingReports ? (
                  <div className="py-12 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-rose-600" />
                    <span>Loading protection reports...</span>
                  </div>
                ) : reports.length === 0 ? (
                  <div className="py-8 text-center space-y-2 text-xs text-slate-400">
                    <ShieldCheck className="w-8 h-8 mx-auto text-emerald-500" />
                    <p className="font-semibold text-slate-700">No active threats in this category</p>
                    <p>All monitored canopy sectors are currently stable.</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[580px] overflow-y-auto pr-1 divide-y divide-slate-100">
                    {reports.map(rep => (
                      <div
                        key={rep.id}
                        onClick={() => setSelectedReport(rep)}
                        className={`p-3 rounded-xl cursor-pointer transition border text-xs space-y-1.5 ${
                          selectedReport?.id === rep.id
                            ? 'bg-rose-50/70 border-rose-300 shadow-xs'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900">{rep.tree_species || 'Canopy Specimen'}</span>
                          <Badge variant={rep.severity === 'critical' ? 'rose' : rep.severity === 'high' ? 'amber' : 'forest'} size="sm">
                            {rep.severity.toUpperCase()}
                          </Badge>
                        </div>
                        <p className="text-slate-500 text-[11px] line-clamp-1">{rep.description}</p>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-rose-600" />
                            {rep.location_name || 'Mapped GPS'}
                          </span>
                          <span className="font-medium text-emerald-700 capitalize">{rep.status.replace(/_/g, ' ')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Selected Report Detailed Case File & Responder Notes */}
          <div className="lg:col-span-7 space-y-4">
            {selectedReport ? (
              <Card>
                <CardHeader className="bg-slate-50 border-b border-slate-200">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Badge variant={selectedReport.severity === 'critical' ? 'rose' : 'amber'} size="sm">
                          {selectedReport.severity.toUpperCase()} THREAT
                        </Badge>
                        <Badge variant="emerald" size="sm">
                          STATUS: {selectedReport.status.toUpperCase()}
                        </Badge>
                      </div>
                      <CardTitle className="text-lg mt-1 text-slate-900">
                        {selectedReport.tree_species || 'Protected Canopy'}
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Reported by {selectedReport.reporter_name} on {new Date(selectedReport.created_at).toLocaleDateString()}
                      </CardDescription>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setActiveTab('map');
                        setLayerFilter('protection');
                      }}
                      icon={<MapPin className="w-3.5 h-3.5 text-rose-600" />}
                      className="text-xs"
                    >
                      Locate on Map
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 pt-4 text-xs">
                  {(selectedReport.photo_urls?.[0] || (selectedReport as any).photo_url) && (
                    <div className="rounded-xl overflow-hidden border border-slate-200 aspect-video max-h-72">
                      <img src={selectedReport.photo_urls?.[0] || (selectedReport as any).photo_url} alt="Damage evidence" className="w-full h-full object-cover" />
                    </div>
                  )}

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                    <span className="font-bold text-slate-800 block text-xs">Incident Description</span>
                    <p className="text-slate-700 leading-relaxed">{selectedReport.description}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <span className="text-slate-500 block text-[11px]">Threat Category</span>
                      <strong className="text-slate-800 capitalize font-medium">{selectedReport.threat_category.replace(/_/g, ' ')}</strong>
                    </div>
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <span className="text-slate-500 block text-[11px]">Report Urgency</span>
                      <strong className="text-slate-800 capitalize font-medium">{selectedReport.urgency}</strong>
                    </div>
                  </div>

                  {/* Responder Update Posting Form */}
                  <div className="p-4 bg-sage-50/70 border border-sage-200 rounded-xl space-y-3">
                    <span className="font-bold text-slate-900 block text-xs flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-forest-700" />
                      Responder & Field Dispatch Log
                    </span>

                    {updateError && (
                      <div className="p-2.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-xs">
                        {updateError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-700 text-[11px] font-medium mb-1">Update Status</label>
                        <select
                          value={newStatus}
                          onChange={e => setNewStatus(e.target.value as ProtectionStatus)}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs"
                        >
                          <option value="submitted">Submitted (Pending Review)</option>
                          <option value="under_review">Under Forensics Review</option>
                          <option value="action_needed">Immediate Action Needed</option>
                          <option value="in_progress">Mitigation In Progress</option>
                          <option value="resolved">Threat Resolved / Mitigated</option>
                          <option value="closed">Case Closed</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-700 text-[11px] font-medium mb-1">Responder</label>
                        <input
                          type="text"
                          disabled
                          value={currentUserName}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-slate-100 text-slate-600 text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <textarea
                        rows={2}
                        value={updateText}
                        onChange={e => setUpdateText(e.target.value)}
                        placeholder="Log dispatch actions, fence installation, municipal stop-work order, or arborist diagnosis..."
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs resize-none"
                      />
                    </div>

                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={handleAddUpdate}
                        disabled={updateLoading || !updateText.trim()}
                        icon={updateLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                        className="text-xs"
                      >
                        Post Field Log
                      </Button>
                    </div>
                  </div>

                  {/* Responder Updates Timeline */}
                  {reportUpdates.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-slate-500" /> Field Dispatch History ({reportUpdates.length})
                      </h4>
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {reportUpdates.map(upd => (
                          <div key={upd.id} className="p-3 bg-white border border-slate-200 rounded-xl text-xs space-y-1">
                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <strong className="text-slate-800">{upd.responder_name}</strong>
                              <span>{new Date(upd.created_at).toLocaleString()}</span>
                            </div>
                            <p className="text-slate-700">{upd.update_text}</p>
                            {upd.status_change_to && (
                              <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                                Status -&gt; {upd.status_change_to.replace(/_/g, ' ')}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Card className="p-12 text-center text-slate-400">
                <p className="text-xs">Select an incident from the list to inspect case files.</p>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: MY REPORTS */}
      {activeTab === 'my-reports' && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>My Submitted Canopy Protection Alerts</CardTitle>
                <CardDescription>Track the review status and field response to threats you flagged.</CardDescription>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setShowReportModal(true)}
                icon={<PlusCircle className="w-3.5 h-3.5" />}
                className="text-xs bg-rose-600 hover:bg-rose-700"
              >
                File New Alert
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {reports.filter(r => r.reporter_id === currentUserId).length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 mx-auto text-emerald-500" />
                <p className="text-xs font-semibold text-slate-700">You haven't submitted any protection reports yet</p>
                <p className="text-xs text-slate-400">If you observe illegal tree cutting or root damage, report it here.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {reports
                  .filter(r => r.reporter_id === currentUserId)
                  .map(rep => (
                    <div key={rep.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{rep.tree_species || 'Protected Canopy'}</span>
                          <Badge variant={rep.severity === 'critical' ? 'rose' : 'amber'} size="sm">
                            {rep.severity.toUpperCase()}
                          </Badge>
                          <Badge variant="emerald" size="sm">
                            {rep.status.toUpperCase()}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-500">{rep.location_name} · {rep.description}</p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setSelectedReport(rep);
                          setActiveTab('protection-hub');
                        }}
                        className="text-xs"
                      >
                        View Case Details
                      </Button>
                    </div>
                  ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* NEW REPORT MODAL */}
      {showReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-rose-600">
                <ShieldAlert className="w-5 h-5" />
                <h3 className="font-bold text-slate-900 text-base">Submit Tree Protection Alert</h3>
              </div>
              <button onClick={() => setShowReportModal(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {reportError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{reportError}</span>
              </div>
            )}

            {reportSuccess ? (
              <div className="text-center py-8 space-y-2">
                <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
                <p className="font-bold text-slate-800 text-sm">Protection Report Logged!</p>
                <p className="text-xs text-slate-500">Live coordinates registered to the unified planetary map.</p>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Tree Species / Identification *</label>
                  <input
                    type="text"
                    placeholder="e.g. Mature Western Redcedar or 150-yr Bur Oak"
                    value={reportForm.tree_species}
                    onChange={e => setReportForm(p => ({ ...p, tree_species: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-700 font-medium mb-1">Threat Category</label>
                    <select
                      value={reportForm.threat_category}
                      onChange={e => setReportForm(p => ({ ...p, threat_category: e.target.value as any }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {THREAT_CATEGORIES.filter(c => c.key !== 'all').map(c => (
                        <option key={c.key} value={c.key}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-700 font-medium mb-1">Threat Severity</label>
                    <select
                      value={reportForm.severity}
                      onChange={e => setReportForm(p => ({ ...p, severity: e.target.value as any }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="critical">Critical (Imminent Felling)</option>
                      <option value="high">High Threat</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low (Monitoring)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-medium mb-1">Location / Landmark Description *</label>
                  <input
                    type="text"
                    placeholder="e.g. West boundary of Skykomish River trail"
                    value={reportForm.location_name}
                    onChange={e => setReportForm(p => ({ ...p, location_name: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-slate-700 font-medium">Pin Exact Threat Location on Map</label>
                    <button
                      type="button"
                      onClick={() => {
                        if (!navigator.geolocation) {
                          setReportError('Browser geolocation not available.');
                          return;
                        }
                        navigator.geolocation.getCurrentPosition(
                          (pos) => {
                            setReportForm(p => ({
                              ...p,
                              latitude: Number(pos.coords.latitude.toFixed(6)),
                              longitude: Number(pos.coords.longitude.toFixed(6))
                            }));
                          },
                          (err) => setReportError(`GPS error: ${err.message}`),
                          { enableHighAccuracy: true, timeout: 8000 }
                        );
                      }}
                      className="text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-lg border border-rose-200"
                    >
                      Use My GPS
                    </button>
                  </div>
                  <div className="rounded-xl overflow-hidden border border-slate-200">
                    <InteractiveMap
                      center={[reportForm.latitude, reportForm.longitude]}
                      zoom={13}
                      height="200px"
                      enableClickToPick={true}
                      enableSearch={true}
                      selectedLocation={{ lat: reportForm.latitude, lng: reportForm.longitude }}
                      onLocationSelect={(loc) => {
                        setReportForm(p => ({
                          ...p,
                          latitude: Number(loc.lat.toFixed(6)),
                          longitude: Number(loc.lng.toFixed(6)),
                          location_name: p.location_name || loc.address
                        }));
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-slate-700 font-medium mb-1">Latitude</label>
                      <input
                        type="number"
                        step="any"
                        value={reportForm.latitude}
                        onChange={e => setReportForm(p => ({ ...p, latitude: Number(e.target.value) }))}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-700 font-medium mb-1">Longitude</label>
                      <input
                        type="number"
                        step="any"
                        value={reportForm.longitude}
                        onChange={e => setReportForm(p => ({ ...p, longitude: Number(e.target.value) }))}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <ImageUpload
                    label="Threat Evidence Photo"
                    value={reportForm.photo_url}
                    onChange={url => setReportForm(p => ({ ...p, photo_url: url }))}
                    bucket="evidence"
                    userId={currentUserId}
                    folder="threats"
                    placeholderText="Upload photo of tree damage / felling activity"
                    aspectRatio="video"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-medium mb-1">Threat Description & Evidence Notes *</label>
                  <textarea
                    rows={3}
                    value={reportForm.description}
                    onChange={e => setReportForm(p => ({ ...p, description: e.target.value }))}
                    placeholder="Describe excavator encroachment, root severing, branch tears, or illegal chainsaw work..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg resize-none"
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={reportForm.is_heritage}
                    onChange={e => setReportForm(p => ({ ...p, is_heritage: e.target.checked }))}
                    className="rounded text-rose-600 focus:ring-rose-500"
                  />
                  <span className="text-slate-800 font-medium">Nominate as Ancient / Heritage Landmark Tree</span>
                </label>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button onClick={() => setShowReportModal(false)} className="px-3 py-1.5 text-xs text-slate-600">Cancel</button>
                  <button
                    onClick={handleCreateReport}
                    disabled={reportSubmitting || !reportForm.tree_species || !reportForm.description}
                    className="flex items-center gap-1.5 px-4 py-2 bg-rose-600 text-white rounded-xl text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                  >
                    {reportSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Submit Protection Alert
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
