import React, { useState, useEffect } from 'react';
import {
  ArrowLeft, Coins, MapPin, Calendar, Users, ShieldCheck, TreePine,
  TrendingUp, BookOpen, Award, AlertCircle, CheckCircle2, Sprout, Heart, X, Send,
  Plus, Edit3, CheckSquare, Clock, Upload, ExternalLink, ShieldAlert, Trash2, Rocket
} from 'lucide-react';
import { Project, FundingCampaign, ProjectMilestone, ProjectUpdate, ProjectTask } from '../../types/project';
import {
  fetchProjectCampaign, fetchMilestones, fetchProjectUpdates, createPledge,
  createProjectUpdate, completeMilestone, submitProjectForReview,
  fetchProjectTasks, claimProjectTask, submitProjectTaskWork, reviewProjectTask,
  createProjectTask, updateProject, deleteProject,
  associateProjectWithCommunity, associateSquadWithProject
} from '../../services/projectService';
import { fetchCommunities, fetchSquads } from '../../services/communityService';
import { DbCommunity, DbSquad } from '../../types/community';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { InteractiveMap } from '../map/InteractiveMap';
import { useNavigate } from 'react-router-dom';

interface ProjectDetailProps {
  project: Project;
  onBack: () => void;
  currentUserId?: string;
  currentUserName?: string;
  onNavigateTab?: (tab: string, projectId: string) => void;
}

export const ProjectDetail: React.FC<ProjectDetailProps> = ({
  project,
  onBack,
  currentUserId,
  currentUserName,
  onNavigateTab
}) => {
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState<FundingCampaign | null>(null);
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [updates, setUpdates] = useState<ProjectUpdate[]>([]);
  const [tasks, setTasks] = useState<ProjectTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'funding' | 'progress' | 'tasks' | 'community' | 'map'>('overview');

  // Task Filter & Work Submission Modal
  const [taskFilter, setTaskFilter] = useState<'all' | 'open' | 'claimed' | 'in_review' | 'completed'>('all');
  const [selectedTaskToSubmit, setSelectedTaskToSubmit] = useState<ProjectTask | null>(null);
  const [evidenceNotes, setEvidenceNotes] = useState('');
  const [evidencePhoto, setEvidencePhoto] = useState('');
  const [submittingWork, setSubmittingWork] = useState(false);
  const [taskFeedback, setTaskFeedback] = useState<string | null>(null);

  // Reviewing modal / form state (for owner/lead)
  const [selectedTaskToReview, setSelectedTaskToReview] = useState<ProjectTask | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject'>('approve');
  const [reviewNotes, setReviewNotes] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Create task modal state
  const [showCreateTaskModal, setShowCreateTaskModal] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPoints, setNewTaskPoints] = useState('50');
  const [newTaskPriority, setNewTaskPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [creatingTask, setCreatingTask] = useState(false);

  // Pledge form
  const [showPledgeForm, setShowPledgeForm] = useState(false);
  const [pledgeAmount, setPledgeAmount] = useState('');
  const [pledgeName, setPledgeName] = useState(currentUserName || '');
  const [pledgeEmail, setPledgeEmail] = useState('');
  const [pledgeAnon, setPledgeAnon] = useState(false);
  const [pledgeType, setPledgeType] = useState<'financial_pledge' | 'in_kind_pledge' | 'seedling_pledge'>('financial_pledge');
  const [pledgeSubmitting, setPledgeSubmitting] = useState(false);
  const [pledgeSuccess, setPledgeSuccess] = useState(false);
  const [pledgeError, setPledgeError] = useState<string | null>(null);
  const [localProject, setLocalProject] = useState(project);

  // Post update form (owner only)
  const [showUpdateForm, setShowUpdateForm] = useState(false);
  const [updateTitle, setUpdateTitle] = useState('');
  const [updateContent, setUpdateContent] = useState('');
  const [updateSubmitting, setUpdateSubmitting] = useState(false);
  const [updateSuccess, setUpdateSuccess] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  // Submit for review (owner only)
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);

  // Real Community & Squad Integration state
  const [communities, setCommunities] = useState<DbCommunity[]>([]);
  const [squads, setSquads] = useState<DbSquad[]>([]);
  const [linkingOrg, setLinkingOrg] = useState(false);

  const isOwner = localProject.owner_id === currentUserId;

  useEffect(() => {
    setLocalProject(project);
  }, [project]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [camp, miles, upds, tks, commRes, squadRes] = await Promise.all([
        fetchProjectCampaign(project.id),
        fetchMilestones(project.id),
        fetchProjectUpdates(project.id),
        fetchProjectTasks(project.id),
        fetchCommunities(),
        fetchSquads()
      ]);
      setCampaign(camp);
      setMilestones(miles);
      setUpdates(upds);
      setTasks(tks);
      setCommunities(commRes.data || []);
      setSquads(squadRes.data || []);
    } catch (err) {
      console.error('Failed to load project details:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel(`project-detail-${project.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'project_tasks', filter: `project_id=eq.${project.id}` },
        () => {
          fetchProjectTasks(project.id).then(setTasks).catch(() => {});
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'projects', filter: `id=eq.${project.id}` },
        (payload) => {
          if (payload.new) {
            setLocalProject(prev => ({ ...prev, ...(payload.new as Partial<Project>) }));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [project.id]);

  const handleClaimTask = async (taskId: string) => {
    if (!currentUserId) {
      setTaskFeedback('Please sign in to claim and execute project tasks.');
      setTimeout(() => setTaskFeedback(null), 3000);
      return;
    }
    const res = await claimProjectTask(taskId, currentUserId, currentUserName || 'Green Volunteer');
    if (res.success && res.task) {
      setTasks(prev => prev.map(t => t.id === taskId ? res.task! : t));
      setTaskFeedback('✓ Task claimed! You can now start field work and submit completion evidence.');
    } else {
      setTaskFeedback(res.error || 'Failed to claim task');
    }
    setTimeout(() => setTaskFeedback(null), 4000);
  };

  const handleSubmitTaskWork = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTaskToSubmit || !currentUserId) return;
    setSubmittingWork(true);
    const res = await submitProjectTaskWork(
      selectedTaskToSubmit.id,
      evidenceNotes,
      evidencePhoto || undefined
    );
    setSubmittingWork(false);
    if (res.success && res.task) {
      setTasks(prev => prev.map(t => t.id === selectedTaskToSubmit.id ? res.task! : t));
      setSelectedTaskToSubmit(null);
      setEvidenceNotes('');
      setEvidencePhoto('');
      setTaskFeedback('✓ Work submitted for lead verification! Points will be credited upon approval.');
    } else {
      setTaskFeedback(res.error || 'Failed to submit work');
    }
    setTimeout(() => setTaskFeedback(null), 4000);
  };

  const handleReviewTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTaskToReview || !currentUserId) return;
    setSubmittingReview(true);
    const res = await reviewProjectTask(
      selectedTaskToReview.id,
      reviewAction === 'approve' ? 'completed' : 'rejected',
      currentUserId,
      reviewNotes
    );
    setSubmittingReview(false);
    if (res.success && res.task) {
      setTasks(prev => prev.map(t => t.id === selectedTaskToReview.id ? res.task! : t));
      setSelectedTaskToReview(null);
      setReviewNotes('');
      setTaskFeedback(
        reviewAction === 'approve'
          ? `✓ Task approved and ${res.pointsAwarded || 0} Green Points credited to volunteer wallet!`
          : 'Task submission rejected with feedback provided.'
      );
    } else {
      setTaskFeedback(res.error || 'Failed to complete review');
    }
    setTimeout(() => setTaskFeedback(null), 4000);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !currentUserId) return;
    setCreatingTask(true);
    const linkedSquad = squads.find(sq => sq.id === localProject.squad_id);
    const res = await createProjectTask({
      project_id: project.id,
      community_id: localProject.community_id,
      squad_id: localProject.squad_id,
      squad_name: linkedSquad?.name,
      title: newTaskTitle.trim(),
      description: newTaskDesc.trim(),
      category: 'planting',
      difficulty: newTaskPriority === 'urgent' || newTaskPriority === 'high' ? 'hard' : newTaskPriority === 'low' ? 'easy' : 'moderate',
      reward_points: parseInt(newTaskPoints) || 50,
      status: 'available'
    });
    setCreatingTask(false);
    if (res.success && res.task) {
      setTasks(prev => [res.task!, ...prev]);
      setShowCreateTaskModal(false);
      setNewTaskTitle('');
      setNewTaskDesc('');
      setTaskFeedback('✓ New task created and made available for volunteer claiming.');
    } else {
      setTaskFeedback(res.error || 'Failed to create task');
    }
    setTimeout(() => setTaskFeedback(null), 4000);
  };

  const handlePublishToggle = async (nextStatus: 'active' | 'draft') => {
    if (!currentUserId || !isOwner) return;
    setStatusUpdating(true);
    const { data, error } = await updateProject(localProject.id, { status: nextStatus }, currentUserId);
    setStatusUpdating(false);
    if (data) {
      setLocalProject(data);
      setTaskFeedback(nextStatus === 'active'
        ? '✓ Project is now Published (Active) in Project Hub and Green Map!'
        : 'Project moved back to Draft mode.');
    } else {
      setTaskFeedback(error?.message || 'Unable to update project visibility.');
    }
    setTimeout(() => setTaskFeedback(null), 4000);
  };

  const handleDeleteProject = async () => {
    if (!isOwner) return;
    setStatusUpdating(true);
    const res = await deleteProject(localProject.id);
    setStatusUpdating(false);
    if (res.success) {
      onBack();
    } else {
      setTaskFeedback(res.error || 'Failed to delete project.');
      setTimeout(() => setTaskFeedback(null), 4000);
    }
  };

  const handleCommunityLinkChange = async (communityId: string) => {
    if (!isOwner) return;
    setLinkingOrg(true);
    const ok = await associateProjectWithCommunity(localProject.id, communityId || null);
    setLinkingOrg(false);
    if (ok) {
      setLocalProject(prev => ({ ...prev, community_id: communityId || undefined }));
      setTaskFeedback(communityId ? '✓ Affiliated Community updated.' : 'Community affiliation cleared.');
      setTimeout(() => setTaskFeedback(null), 3000);
    } else {
      setTaskFeedback('Failed to update affiliated community.');
      setTimeout(() => setTaskFeedback(null), 4000);
    }
  };

  const handleSquadLinkChange = async (squadId: string) => {
    if (!isOwner) return;
    setLinkingOrg(true);
    const ok = await associateSquadWithProject(localProject.id, squadId || null);
    setLinkingOrg(false);
    if (ok) {
      setLocalProject(prev => ({ ...prev, squad_id: squadId || undefined }));
      setTaskFeedback(squadId ? '✓ Deployed Squad updated.' : 'Squad assignment cleared.');
      setTimeout(() => setTaskFeedback(null), 3000);
    } else {
      setTaskFeedback('Failed to update deployed squad.');
      setTimeout(() => setTaskFeedback(null), 4000);
    }
  };

  const handlePledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pledgeName.trim()) return;
    setPledgeError(null);
    try {
      setPledgeSubmitting(true);
      await createPledge({
        project_id: project.id,
        campaign_id: campaign?.id,
        pledge_type: pledgeType,
        amount: parseFloat(pledgeAmount) || 0,
        currency: localProject.currency,
        supporter_name: pledgeName,
        supporter_email: pledgeEmail,
        is_anonymous: pledgeAnon
      }, currentUserId);
      setLocalProject(prev => ({
        ...prev,
        pledged_amount: prev.pledged_amount + (parseFloat(pledgeAmount) || 0),
        supporters_count: prev.supporters_count + 1
      }));
      setPledgeSuccess(true);
      setTimeout(() => { setPledgeSuccess(false); setShowPledgeForm(false); }, 2500);
    } catch (err: any) {
      setPledgeError(err?.message || 'Failed to register pledge. Please try again.');
    } finally {
      setPledgeSubmitting(false);
    }
  };

  const handlePostUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updateTitle.trim() || !updateContent.trim()) return;
    setUpdateError(null);
    try {
      setUpdateSubmitting(true);
      const created = await createProjectUpdate({
        project_id: project.id,
        title: updateTitle.trim(),
        content: updateContent.trim(),
        update_type: 'general',
      }, currentUserId, currentUserName);
      setUpdates(prev => [created, ...prev]);
      setUpdateTitle('');
      setUpdateContent('');
      setUpdateSuccess(true);
      setTimeout(() => { setUpdateSuccess(false); setShowUpdateForm(false); }, 2000);
    } catch (err: any) {
      setUpdateError(err?.message || 'Failed to publish project update.');
    } finally {
      setUpdateSubmitting(false);
    }
  };

  const handleSubmitForReview = async () => {
    if (!currentUserId) return;
    setReviewSubmitting(true);
    setReviewMessage(null);
    const result = await submitProjectForReview(project.id);
    if (result.success) {
      setLocalProject(prev => ({ ...prev, verification_status: 'submitted_for_review' }));
      setReviewMessage('✓ Project submitted for review.');
    } else {
      setReviewMessage(`Error: ${result.error}`);
    }
    setReviewSubmitting(false);
  };

  const handleCompleteMilestone = async (milestoneId: string) => {
    const result = await completeMilestone(milestoneId);
    if (result.success) {
      setMilestones(prev => prev.map(m =>
        m.id === milestoneId ? { ...m, status: 'completed', current_progress_percentage: 100, completion_date: new Date().toISOString() } : m
      ));
      setTaskFeedback('✓ Milestone marked complete.');
      setTimeout(() => setTaskFeedback(null), 3000);
    } else {
      setTaskFeedback(result.error || 'Failed to update milestone.');
      setTimeout(() => setTaskFeedback(null), 4000);
    }
  };

  const totalFunded = localProject.current_funding_raised + localProject.pledged_amount;
  const pct = Math.min(100, Math.round((totalFunded / (localProject.funding_target || 1)) * 100));
  const completedMilestones = milestones.filter(m => m.status === 'completed').length;
  const overallProgress = milestones.length
    ? Math.round(milestones.reduce((acc, m) => acc + m.current_progress_percentage, 0) / milestones.length)
    : 0;

  const verificationColor = {
    verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    reviewed: 'bg-blue-50 text-blue-700 border-blue-200',
    submitted_for_review: 'bg-amber-50 text-amber-700 border-amber-200',
    unverified: 'bg-slate-50 text-slate-600 border-slate-200',
    flagged: 'bg-red-50 text-red-700 border-red-200'
  }[localProject.verification_status] || 'bg-slate-50 text-slate-600 border-slate-200';

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Back button & Owner Quick Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button onClick={onBack} className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900">
          <ArrowLeft className="w-4 h-4" /> Back to Project Hub
        </button>

        {isOwner && (
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-1 rounded-lg text-xs font-bold capitalize border ${
              localProject.status === 'active'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}>
              Status: {localProject.status.replace('_', ' ')}
            </span>

            {localProject.status === 'draft' ? (
              <button
                onClick={() => handlePublishToggle('active')}
                disabled={statusUpdating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50"
              >
                <Rocket className="w-3.5 h-3.5" /> Publish Project
              </button>
            ) : localProject.status === 'active' && (
              <button
                onClick={() => handlePublishToggle('draft')}
                disabled={statusUpdating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" /> Move to Draft
              </button>
            )}

            <button
              onClick={handleDeleteProject}
              disabled={statusUpdating}
              title="Delete Project"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          </div>
        )}
      </div>

      {/* Hero */}
      <div className="relative h-72 md:h-96 rounded-3xl overflow-hidden">
        <img
          src={localProject.cover_image_url || 'https://images.unsplash.com/photo-1511497584788-87676104235f?auto=format&fit=crop&w=1200&q=80'}
          alt={localProject.title}
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
        <div className="absolute bottom-6 left-6 right-6">
          <div className="flex items-center gap-2 mb-2">
            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${verificationColor}`}>
              {localProject.verification_status === 'verified' && <ShieldCheck className="w-3 h-3 inline mr-1" />}
              {localProject.verification_status.replace('_', ' ').toUpperCase()}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white/20 text-white border border-white/30 backdrop-blur-sm">
              {localProject.category.replace(/_/g, ' ')}
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-white leading-tight">{localProject.title}</h1>
          <div className="flex items-center gap-4 mt-2 text-sm text-white/80">
            <span className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5" />{localProject.location_name}</span>
            <span className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5" />By {localProject.owner_name}</span>
          </div>
        </div>
      </div>

      {/* Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Funding Progress', value: `${pct}%`, sub: `${localProject.currency} ${totalFunded.toLocaleString()} of ${localProject.funding_target.toLocaleString()}`, icon: Coins, color: 'emerald' },
          { label: 'Supporters', value: localProject.supporters_count.toString(), sub: 'pledges registered', icon: Heart, color: 'rose' },
          { label: 'Milestones', value: `${completedMilestones}/${milestones.length}`, sub: `${overallProgress}% overall progress`, icon: Award, color: 'amber' },
          { label: 'Volunteers', value: `${localProject.volunteers_registered}/${localProject.volunteers_needed}`, sub: 'field positions filled', icon: Users, color: 'blue' }
        ].map(stat => (
          <div key={stat.label} className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm">
            <div className={`text-${stat.color}-600 mb-2`}><stat.icon className="w-5 h-5" /></div>
            <div className="text-2xl font-extrabold text-slate-900">{stat.value}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{stat.sub}</div>
            <div className="text-[10px] font-semibold text-slate-700 mt-1">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Funding Progress Bar */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm">
        <div className="flex justify-between text-xs font-semibold text-slate-700 mb-2">
          <span>{localProject.currency} {localProject.current_funding_raised.toLocaleString()} <span className="text-emerald-600 font-bold">verified receipts</span> + {localProject.currency} {localProject.pledged_amount.toLocaleString()} <span className="text-amber-600 font-bold">pledged</span></span>
          <span className="text-slate-500">Goal: {localProject.currency} {localProject.funding_target.toLocaleString()}</span>
        </div>
        <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden flex">
          <div className="bg-emerald-600 h-full rounded-l-full transition-all" style={{ width: `${Math.min(100, Math.round((localProject.current_funding_raised / (localProject.funding_target || 1)) * 100))}%` }} />
          <div className="bg-amber-400 h-full transition-all" style={{ width: `${Math.min(100 - Math.round((localProject.current_funding_raised / (localProject.funding_target || 1)) * 100), Math.round((localProject.pledged_amount / (localProject.funding_target || 1)) * 100))}%` }} />
        </div>
        <div className="flex gap-4 mt-2 text-[11px]">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600 inline-block"></span>Verified receipts (project transparency records)</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400 inline-block"></span>Pledged (community interest, not yet fulfilled)</span>
        </div>
      </div>

      {/* Detail Tabs */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="flex border-b border-slate-100 overflow-x-auto">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'tasks', label: `Field Tasks (${tasks.length})` },
            { id: 'community', label: 'Community & Squad' },
            { id: 'funding', label: 'Support Project' },
            { id: 'progress', label: 'Progress & Updates' },
            { id: 'map', label: 'Location Map' }
          ].map(tab => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id as any)}
              className={`flex-1 min-w-[120px] py-3.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === tab.id ? 'bg-slate-50 text-slate-900 border-b-2 border-emerald-600' : 'text-slate-500 hover:text-slate-700'
              }`}>
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-6">
          {taskFeedback && (
            <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-medium flex items-center justify-between">
              <span>{taskFeedback}</span>
              <button onClick={() => setTaskFeedback(null)} className="text-emerald-600 hover:text-emerald-900"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}

          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-bold text-slate-900 mb-2">About This Initiative</h3>
                <p className="text-sm text-slate-700 leading-relaxed">{localProject.description}</p>
              </div>
              {localProject.problem_statement && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-1 flex items-center gap-1.5"><AlertCircle className="w-4 h-4 text-amber-600" />Environmental Problem</h4>
                  <p className="text-sm text-slate-600 leading-relaxed">{localProject.problem_statement}</p>
                </div>
              )}
              {localProject.proposed_solution && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-1 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-emerald-600" />Proposed Solution</h4>
                  <p className="text-sm text-slate-600 leading-relaxed">{localProject.proposed_solution}</p>
                </div>
              )}
              {localProject.objectives?.length > 0 && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-2">Project Objectives</h4>
                  <ul className="space-y-1.5">
                    {localProject.objectives.map((obj, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-700">
                        <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center shrink-0 text-[10px]">{i + 1}</span>
                        {obj}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {localProject.expected_outcomes?.length > 0 && (
                <div>
                  <h4 className="text-sm font-bold text-slate-900 mb-2">Expected Outcomes</h4>
                  <ul className="space-y-1">
                    {localProject.expected_outcomes.map((out, i) => (
                      <li key={i} className="text-xs text-slate-700 flex items-start gap-1.5">
                        <Sprout className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />{out}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 text-xs">
                {[
                  { label: 'Timeline', value: localProject.estimated_timeline },
                  { label: 'Start Date', value: localProject.start_date },
                  { label: 'End Date', value: localProject.end_date },
                  { label: 'Project Type', value: localProject.project_type?.replace('_', ' ') }
                ].filter(r => r.value).map(row => (
                  <div key={row.label} className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <div className="text-slate-500 text-[11px]">{row.label}</div>
                    <div className="font-semibold text-slate-900 mt-0.5 capitalize">{row.value}</div>
                  </div>
                ))}
              </div>
              <div className="flex gap-3 pt-2">
                {onNavigateTab && (
                  <>
                    <button onClick={() => onNavigateTab('volunteers', localProject.id)}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold">
                      View Volunteer Roles
                    </button>
                    <button onClick={() => onNavigateTab('milestones', localProject.id)}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-semibold">
                      View Milestones
                    </button>
                    <button onClick={() => onNavigateTab('impact', localProject.id)}
                      className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold">
                      Impact Estimator
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* TASKS TAB */}
          {activeTab === 'tasks' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <CheckSquare className="w-5 h-5 text-emerald-600" />
                    Field Work & Task Execution
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Claim operational tasks, submit field completion evidence, and earn verified Green Points directly into your wallet.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowCreateTaskModal(true)}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition-colors shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" /> New Task
                  </button>
                </div>
              </div>

              {/* Status Filters */}
              <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs">
                {(['all', 'available', 'in_progress', 'submitted', 'completed'] as const).map(st => (
                  <button
                    key={st}
                    onClick={() => setTaskFilter(st as any)}
                    className={`px-3 py-1.5 rounded-xl font-medium transition-colors capitalize ${
                      taskFilter === st
                        ? 'bg-slate-900 text-white font-semibold'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st === 'all' ? 'All Tasks' : st.replace('_', ' ')}
                  </button>
                ))}
              </div>

              {/* Task Cards Grid */}
              <div className="space-y-3">
                {tasks
                  .filter(t => taskFilter === 'all' || t.status === taskFilter)
                  .map(task => {
                    const isMyTask = task.assigned_to_user_id === currentUserId;
                    const canReview = isOwner || localProject.owner_id === currentUserId;

                    return (
                      <div
                        key={task.id}
                        className="p-4 bg-slate-50 border border-slate-200/80 rounded-2xl hover:border-slate-300 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div className="space-y-1.5 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-slate-900 text-sm">{task.title}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              task.status === 'completed' ? 'bg-emerald-100 text-emerald-800' :
                              task.status === 'submitted' ? 'bg-blue-100 text-blue-800' :
                              task.status === 'in_progress' ? 'bg-amber-100 text-amber-800' :
                              'bg-slate-200 text-slate-700'
                            }`}>
                              {task.status.replace('_', ' ').toUpperCase()}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 capitalize">
                              {task.difficulty} difficulty
                            </span>
                          </div>

                          <p className="text-xs text-slate-600">{task.description}</p>

                          <div className="flex items-center gap-4 text-[11px] text-slate-500 flex-wrap">
                            <span className="flex items-center gap-1 font-semibold text-emerald-700">
                              <Coins className="w-3 h-3 text-emerald-600" /> +{task.reward_points} Green Points
                            </span>
                            {task.assigned_to_name && (
                              <span>Claimed by: <strong className="text-slate-700">{task.assigned_to_name}</strong></span>
                            )}
                            {task.submitted_at && (
                              <span>Submitted: {new Date(task.submitted_at).toLocaleDateString()}</span>
                            )}
                            {task.verification_notes && (
                              <span className="text-slate-600 italic">Notes: "{task.verification_notes}"</span>
                            )}
                          </div>
                        </div>

                        {/* Action buttons per task state */}
                        <div className="flex items-center gap-2 shrink-0">
                          {task.status === 'available' && (
                            <button
                              onClick={() => handleClaimTask(task.id)}
                              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors"
                            >
                              Claim Task
                            </button>
                          )}

                          {task.status === 'in_progress' && isMyTask && (
                            <button
                              onClick={() => setSelectedTaskToSubmit(task)}
                              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5"
                            >
                              <Upload className="w-3.5 h-3.5" /> Submit Work
                            </button>
                          )}

                          {task.status === 'submitted' && canReview && (
                            <button
                              onClick={() => setSelectedTaskToReview(task)}
                              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-colors"
                            >
                              Review Submission
                            </button>
                          )}

                          {task.status === 'completed' && (
                            <span className="flex items-center gap-1 text-xs font-bold text-emerald-600 px-3 py-1.5 bg-emerald-50 rounded-xl border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Verified & Credited
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* COMMUNITY & SQUAD INTEGRATION TAB */}
          {activeTab === 'community' && (() => {
            const matchedCommunity = communities.find(c => c.id === localProject.community_id);
            const matchedSquad = squads.find(sq => sq.id === localProject.squad_id);

            return (
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Users className="w-5 h-5 text-forest-700" />
                    Community & Squad Affiliation
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Connected grassroots networks, regional stewardship chapters, and deployed field action squads.
                  </p>
                </div>

                {isOwner && (
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Link Affiliated Community</label>
                      <select
                        value={localProject.community_id || ''}
                        disabled={linkingOrg}
                        onChange={(e) => handleCommunityLinkChange(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800"
                      >
                        <option value="">No Community Linked (Independent)</option>
                        {communities.map(c => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Assign Field Squad</label>
                      <select
                        value={localProject.squad_id || ''}
                        disabled={linkingOrg}
                        onChange={(e) => handleSquadLinkChange(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800"
                      >
                        <option value="">No Squad Assigned</option>
                        {squads.map(sq => (
                          <option key={sq.id} value={sq.id}>{sq.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Associated Community Card */}
                  <div className="p-5 bg-forest-50/60 rounded-2xl border border-forest-200/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-wider font-bold text-forest-800">
                        Grassroots Chapter
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        matchedCommunity ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}>
                        {matchedCommunity ? 'Connected' : 'Unlinked'}
                      </span>
                    </div>

                    <h4 className="text-base font-bold text-slate-900">
                      {matchedCommunity ? matchedCommunity.name : 'No Community Linked Yet'}
                    </h4>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {matchedCommunity
                        ? (matchedCommunity.description || `${matchedCommunity.members_count || 0} stewards in ${matchedCommunity.location_name}`)
                        : 'Link this project to a Community Network chapter to mobilize local stewards and shared volunteer channels.'}
                    </p>

                    <div className="pt-2">
                      <button
                        onClick={() => navigate('/communities')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-forest-300 hover:bg-forest-100 text-forest-900 rounded-xl text-xs font-bold transition-colors shadow-xs"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> {matchedCommunity ? 'Open Communities Network' : 'Browse Communities'}
                      </button>
                    </div>
                  </div>

                  {/* Associated Squad Card */}
                  <div className="p-5 bg-emerald-50/60 rounded-2xl border border-emerald-200/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-wider font-bold text-emerald-800">
                        Deployed Field Squad
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        matchedSquad ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}>
                        {matchedSquad ? 'Assigned' : 'Open Recruitment'}
                      </span>
                    </div>

                    <h4 className="text-base font-bold text-slate-900">
                      {matchedSquad ? matchedSquad.name : 'No Specific Squad Assigned'}
                    </h4>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {matchedSquad
                        ? (matchedSquad.tagline || `Executing field tasks across ${matchedSquad.location_name}`)
                        : 'Assign a Green Squad to coordinate site prep, tree planting tasks, and field verification.'}
                    </p>

                    <div className="pt-2">
                      <button
                        onClick={() => navigate('/communities?tab=squads')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs"
                      >
                        <Users className="w-3.5 h-3.5" /> {matchedSquad ? 'Join or View Squad' : 'Find a Squad'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {activeTab === 'funding' && (
            <div className="space-y-5">
              {pledgeSuccess && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-sm font-semibold text-emerald-800 text-center">
                  ✓ Thank you! Your pledge has been recorded. Greenverse does not process real payments — your pledge is a community commitment tracked transparently.
                </div>
              )}

              {!showPledgeForm ? (
                <div className="space-y-4">
                  {campaign && (
                    <>
                      <h3 className="text-base font-bold text-slate-900">{campaign.title}</h3>
                      <p className="text-sm text-slate-600 leading-relaxed">{campaign.description}</p>
                      {campaign.budget_purpose && (
                        <div className="p-3 bg-emerald-50 border border-emerald-100 rounded-xl text-xs text-emerald-900">
                          <strong>Budget Purpose:</strong> {campaign.budget_purpose}
                        </div>
                      )}

                      {campaign.tiers && campaign.tiers.length > 0 && (
                        <div className="space-y-3">
                          <h4 className="text-sm font-bold text-slate-900">Contribution Tiers</h4>
                          {campaign.tiers.map(tier => (
                            <div key={tier.id} className="p-4 border border-slate-200 rounded-2xl hover:border-emerald-300 transition-colors">
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-bold text-slate-900 text-sm">{tier.title}</span>
                                <span className="text-emerald-700 font-extrabold">{campaign.currency} {tier.amount}</span>
                              </div>
                              <p className="text-xs text-slate-600 mb-2">{tier.description}</p>
                              <div className="flex flex-wrap gap-1 mb-2">
                                {tier.benefits.map((b, bi) => (
                                  <span key={bi} className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px] font-medium">{b}</span>
                                ))}
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] text-slate-500">{tier.backers_count} backers</span>
                                <button onClick={() => { setPledgeAmount(String(tier.amount)); setShowPledgeForm(true); }}
                                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold">
                                  Select Tier
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  <button onClick={() => setShowPledgeForm(true)}
                    className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-sm font-bold transition-colors">
                    Register Your Pledge / Support
                  </button>

                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                    <strong>⚠ Important:</strong> This registers your pledge as a community commitment. No real payment is processed through Greenverse at this time. Payment gateway integration (Razorpay / Stripe) requires separate configuration and project admin activation.
                  </div>
                </div>
              ) : (
                <form onSubmit={handlePledge} className="space-y-4">
                  <h3 className="font-bold text-slate-900">Register Your Support</h3>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Support Type</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'financial_pledge', label: 'Financial Pledge' },
                        { id: 'in_kind_pledge', label: 'In-Kind Support' },
                        { id: 'seedling_pledge', label: 'Seedlings / Plants' }
                      ].map(t => (
                        <button key={t.id} type="button" onClick={() => setPledgeType(t.id as any)}
                          className={`p-2.5 rounded-xl border text-xs font-medium text-center ${pledgeType === t.id ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-600'}`}>
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {pledgeType === 'financial_pledge' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Pledge Amount ({localProject.currency})</label>
                      <input type="number" min="1" value={pledgeAmount} onChange={e => setPledgeAmount(e.target.value)}
                        placeholder="e.g. 50" className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl" />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Your Name *</label>
                    <input type="text" required value={pledgeName} onChange={e => setPledgeName(e.target.value)}
                      placeholder="Displayed in supporter list" className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Email (Optional)</label>
                    <input type="email" value={pledgeEmail} onChange={e => setPledgeEmail(e.target.value)}
                      placeholder="For project update notifications only" className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl" />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={pledgeAnon} onChange={e => setPledgeAnon(e.target.checked)} className="rounded" />
                    Register as anonymous supporter (name hidden from public list)
                  </label>
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed">
                    <strong>Payment Disclosure:</strong> Payment processing is not configured in this deployment. Submitting this form records a community pledge of intent only. No payment gateway transaction will take place and no money is transferred.
                  </div>
                  {pledgeError && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
                      {pledgeError}
                    </div>
                  )}
                  <div className="flex gap-3">
                    <button type="button" onClick={() => setShowPledgeForm(false)}
                      className="px-4 py-2 text-sm font-semibold text-slate-600 hover:text-slate-900">Cancel</button>
                    <button type="submit" disabled={pledgeSubmitting}
                      className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold disabled:opacity-50">
                      {pledgeSubmitting ? 'Registering...' : 'Confirm Pledge'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {activeTab === 'progress' && (
            <div className="space-y-6">
              {milestones.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Project Milestones</h3>
                  <div className="space-y-3">
                    {milestones.map(m => (
                      <div key={m.id} className={`p-4 rounded-2xl border transition-all ${
                        m.status === 'completed' ? 'bg-emerald-50 border-emerald-200' :
                        m.status === 'in_progress' ? 'bg-blue-50 border-blue-200' :
                        m.status === 'overdue' ? 'bg-red-50 border-red-200' :
                        'bg-slate-50 border-slate-200'
                      }`}>
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-xs font-bold text-slate-900">{m.title}</h4>
                          <div className="flex items-center gap-2">
                            {isOwner && m.status !== 'completed' && (
                              <button
                                onClick={() => handleCompleteMilestone(m.id)}
                                className="px-2 py-0.5 bg-emerald-600 text-white rounded text-[10px] font-bold hover:bg-emerald-700 transition-colors"
                              >
                                Mark Complete
                              </button>
                            )}
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              m.status === 'completed' ? 'bg-emerald-600 text-white' :
                              m.status === 'in_progress' ? 'bg-blue-600 text-white' :
                              m.status === 'overdue' ? 'bg-red-600 text-white' :
                              'bg-slate-300 text-slate-700'
                            }`}>{m.status.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <div className="w-full bg-white rounded-full h-2 mb-2">
                          <div className={`h-full rounded-full ${m.status === 'completed' ? 'bg-emerald-600' : 'bg-blue-500'}`}
                            style={{ width: `${m.current_progress_percentage}%` }} />
                        </div>
                        <div className="flex justify-between text-[11px] text-slate-600">
                          <span>{m.current_progress_percentage}% complete</span>
                          <span>Due: {new Date(m.due_date).toLocaleDateString()}</span>
                        </div>
                        {m.responsible_member_name && (
                          <div className="text-[11px] text-slate-500 mt-1">Lead: {m.responsible_member_name}</div>
                        )}
                        {m.evidence_url && m.status === 'completed' && (
                          <a href={m.evidence_url} target="_blank" rel="noopener noreferrer"
                            className="text-[11px] text-emerald-700 underline mt-1 inline-block">View Evidence</a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-slate-900">Project Updates</h3>
                  {isOwner && (
                    <button onClick={() => setShowUpdateForm(!showUpdateForm)}
                      className="flex items-center gap-1 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold hover:bg-emerald-700 transition-colors">
                      <Plus className="w-3 h-3" /> Post Update
                    </button>
                  )}
                </div>

                {/* Owner: Post update form */}
                {isOwner && showUpdateForm && (
                  <form onSubmit={handlePostUpdate} className="mb-4 p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                    <input type="text" required value={updateTitle} onChange={e => setUpdateTitle(e.target.value)}
                      placeholder="Update title..." className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl" />
                    <textarea required value={updateContent} onChange={e => setUpdateContent(e.target.value)}
                      rows={3} placeholder="Describe the update..." className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl resize-none" />
                    {updateError && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
                        {updateError}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <button type="submit" disabled={updateSubmitting}
                        className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold disabled:opacity-60">
                        <Send className="w-3 h-3" /> {updateSubmitting ? 'Posting…' : 'Post Update'}
                      </button>
                      <button type="button" onClick={() => setShowUpdateForm(false)}
                        className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold">
                        Cancel
                      </button>
                      {updateSuccess && <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Posted!</span>}
                    </div>
                  </form>
                )}

                {/* Owner: Submit for review panel */}
                {isOwner && (localProject.verification_status === 'unverified' || localProject.verification_status === 'flagged') && (
                  <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-2xl">
                    <p className="text-xs text-amber-900 mb-2">Your project is <strong>{localProject.verification_status}</strong>. Submit it for community verification to build trust.</p>
                    <div className="flex items-center gap-3">
                      <button onClick={handleSubmitForReview} disabled={reviewSubmitting}
                        className="px-4 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-bold hover:bg-amber-700 disabled:opacity-60 transition-colors">
                        {reviewSubmitting ? 'Submitting…' : 'Submit for Review'}
                      </button>
                      {reviewMessage && <span className="text-xs text-amber-900">{reviewMessage}</span>}
                    </div>
                  </div>
                )}

                {updates.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No updates posted yet.</p>
                ) : (
                  <div className="space-y-4">
                    {updates.map(upd => (
                      <div key={upd.id} className="border-l-2 border-emerald-300 pl-4">
                        <div className="text-[11px] text-slate-500">{upd.author_name} · {new Date(upd.created_at).toLocaleDateString()}</div>
                        <h4 className="text-xs font-bold text-slate-900 mt-0.5">{upd.title}</h4>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{upd.content}</p>
                        {upd.media_url && (
                          <img src={upd.media_url} alt="Update media" className="mt-2 w-full max-h-32 object-cover rounded-lg" />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'map' && localProject.latitude && localProject.longitude && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2"><MapPin className="w-4 h-4 text-emerald-600" />Project Location</h3>
              <div className="rounded-xl overflow-hidden border border-slate-200">
                <InteractiveMap
                  center={[localProject.latitude, localProject.longitude]}
                  zoom={13}
                  height="380px"
                  enableClickToPick={false}
                  enableSearch={false}
                  markers={[{
                    id: localProject.id,
                    lat: localProject.latitude,
                    lng: localProject.longitude,
                    title: localProject.title,
                    subtitle: localProject.location_name,
                    variant: 'emerald'
                  }]}
                />
              </div>
              <p className="text-xs text-slate-500">Coordinates: {localProject.latitude.toFixed(5)}°, {localProject.longitude.toFixed(5)}° · Source: OpenStreetMap</p>
            </div>
          )}
        </div>
      </div>

      {/* SUBMIT TASK WORK MODAL */}
      {selectedTaskToSubmit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Upload className="w-5 h-5 text-emerald-600" /> Submit Field Completion Evidence
              </h3>
              <button onClick={() => setSelectedTaskToSubmit(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <span className="text-xs font-semibold text-slate-500">Task Title</span>
              <div className="text-sm font-bold text-slate-900">{selectedTaskToSubmit.title}</div>
            </div>

            <form onSubmit={handleSubmitTaskWork} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Field Execution Notes & Details <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={evidenceNotes}
                  onChange={e => setEvidenceNotes(e.target.value)}
                  placeholder="Detail the work carried out (e.g. 50 native redcedar saplings staked, mulch applied, photo evidence attached)..."
                  className="w-full px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Evidence Photo URL (Optional)
                </label>
                <input
                  type="url"
                  value={evidencePhoto}
                  onChange={e => setEvidencePhoto(e.target.value)}
                  placeholder="https://images.unsplash.com/photo-..."
                  className="w-full px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-[11px] text-emerald-800">
                Upon project coordinator review and verification, <strong>+{selectedTaskToSubmit.reward_points} Green Points</strong> will be atomically credited to your user wallet.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedTaskToSubmit(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingWork}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50"
                >
                  {submittingWork ? 'Submitting...' : 'Submit Evidence'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REVIEW TASK SUBMISSION MODAL */}
      {selectedTaskToReview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-amber-600" /> Review Field Work Submission
              </h3>
              <button onClick={() => setSelectedTaskToReview(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1">
              <span className="text-xs font-semibold text-slate-500">Task Title</span>
              <div className="text-sm font-bold text-slate-900">{selectedTaskToReview.title}</div>
              <div className="text-xs text-slate-600">Volunteer: {selectedTaskToReview.assigned_to_name || 'Assigned Volunteer'}</div>
            </div>

            {selectedTaskToReview.evidence_text && (
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700">
                <span className="font-bold text-slate-800 block mb-1">Submitted Evidence:</span>
                {selectedTaskToReview.evidence_text}
              </div>
            )}

            {selectedTaskToReview.evidence_url && (
              <img
                src={selectedTaskToReview.evidence_url}
                alt="Field submission evidence"
                className="w-full h-44 object-cover rounded-xl border border-slate-200"
              />
            )}

            <form onSubmit={handleReviewTask} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Decision</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewAction('approve')}
                    className={`py-2 rounded-xl text-xs font-bold border transition-colors ${
                      reviewAction === 'approve'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    ✓ Approve & Award Points
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewAction('reject')}
                    className={`py-2 rounded-xl text-xs font-bold border transition-colors ${
                      reviewAction === 'reject'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    ✕ Request Revisions
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Feedback / Verification Notes</label>
                <textarea
                  rows={2}
                  value={reviewNotes}
                  onChange={e => setReviewNotes(e.target.value)}
                  placeholder="Notes recorded with verification transaction..."
                  className="w-full px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedTaskToReview(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingReview}
                  className="px-4 py-2 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50"
                >
                  {submittingReview ? 'Processing...' : 'Confirm Decision'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE TASK MODAL */}
      {showCreateTaskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-600" /> Create Project Field Task
              </h3>
              <button onClick={() => setShowCreateTaskModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Task Title <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newTaskTitle}
                  onChange={e => setNewTaskTitle(e.target.value)}
                  placeholder="e.g. Inspect Soil Moisture Loggers Sector 4"
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={newTaskDesc}
                  onChange={e => setNewTaskDesc(e.target.value)}
                  placeholder="Instructions for volunteer stewards..."
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Green Points Reward</label>
                  <input
                    type="number"
                    min="10"
                    max="500"
                    value={newTaskPoints}
                    onChange={e => setNewTaskPoints(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    value={newTaskPriority}
                    onChange={e => setNewTaskPriority(e.target.value as any)}
                    className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateTaskModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingTask}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50"
                >
                  {creatingTask ? 'Creating...' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
