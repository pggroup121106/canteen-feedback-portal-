import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Toaster, toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { 
  FeedbackEntry, 
  Plant, 
  SystemSettings, 
  FeedbackFilterOptions,
  AdminProfile,
  ActionTakenEntry
} from './types/database';
import { 
  fetchFeedbacks, 
  fetchPlants, 
  migrateLocalPlantsToApi,
  fetchSettings, 
  fetchAdmins,
  saveAdminUser,
  updateAdminUser,
  deleteAdminUser,
  savePlant,
  updatePlant, 
  deletePlant,
  deleteFeedbackEntry,
  deleteMultipleFeedbackEntries,
  calculateDashboardStats,
  subscribeToRealtimeFeedback,
  setAdminSession,
  getCurrentAdminSession,
  fetchActions
} from './lib/supabase';
import { sendDesktopNotification } from './lib/soundEffects';

// Kiosk & Admin Components
import { FeedbackFlow } from './components/kiosk/FeedbackFlow';
import { AdminLayout, AdminTab } from './components/admin/AdminLayout';
import { AdminLogin } from './components/admin/AdminLogin';
import { DashboardOverview } from './components/admin/DashboardOverview';
import { FeedbackTable } from './components/admin/FeedbackTable';
import { SettingsPage } from './components/admin/SettingsPage';
import { EmployeeFeedView } from './components/admin/EmployeeFeedView';
import { UnsatisfiedFeedbackView } from './components/admin/UnsatisfiedFeedbackView';
import { ActionManagementView } from './components/admin/ActionManagementView';
import { ActionTakenHistoryView } from './components/admin/ActionTakenHistoryView';
import { EmailLogsView } from './components/admin/EmailLogsView';
import { ActionManagementModal } from './components/admin/ActionManagementModal';
import { LiveFeedbackPopupModal } from './components/common/LiveFeedbackPopupModal';
import { StartScreen } from './components/common/StartScreen';

// Web Audio Chime Sound for Real-time Popup Alert
const playAlertChime = () => {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
    
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
    
    osc.connect(gain);
    gain.connect(ctx.destination);
    
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch (e) {
    // Silent fail if audio blocked
  }
};

export const App: React.FC = () => {
  const [appMode, setAppMode] = useState<'start_screen' | 'admin_login' | 'admin_dashboard' | 'kiosk'>('start_screen');
  const [activeAdmin, setActiveAdmin] = useState<AdminProfile | null>(null);
  const [adminTab, setAdminTab] = useState<AdminTab>('dashboard');
  // Track if kiosk was opened via QR scan (public URL) — hides Admin Portal button
  const [isQrKiosk, setIsQrKiosk] = useState<boolean>(false);

  const [feedbacks, setFeedbacks] = useState<FeedbackEntry[]>([]);
  const [plants, setPlants] = useState<Plant[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminProfile[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Action Management & Grouped Issue State
  const [actions, setActions] = useState<ActionTakenEntry[]>([]);
  const [isGlobalActionModalOpen, setIsGlobalActionModalOpen] = useState(false);
  const [selectedFeedbacksForAction, setSelectedFeedbacksForAction] = useState<FeedbackEntry[]>([]);
  const [editingActionForModal, setEditingActionForModal] = useState<ActionTakenEntry | null>(null);

  // Header Analytics Filter Bar Toggle State
  const [isHeaderFilterOpen, setIsHeaderFilterOpen] = useState<boolean>(false);

  // Real-time Popup Alert State (compact stacked toasts)
  const [liveAlerts, setLiveAlerts] = useState<FeedbackEntry[]>([]);

  // Unread feedback count for sidebar badge
  const [unreadCount, setUnreadCount] = useState<number>(0);

  // Active Filter State
  const [activeFilters, setActiveFilters] = useState<FeedbackFilterOptions>({});
  const activeFiltersRef = useRef(activeFilters);
  
  // Track previous feedback IDs to detect brand new submissions
  const previousFeedbackIdsRef = useRef<Set<string>>(new Set());
  const appModeRef = useRef(appMode);
  const activeAdminRef = useRef(activeAdmin);
  const alertedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    appModeRef.current = appMode;
  }, [appMode]);

  useEffect(() => {
    activeAdminRef.current = activeAdmin;
  }, [activeAdmin]);

  useEffect(() => {
    activeFiltersRef.current = activeFilters;
  }, [activeFilters]);

  // Automated background trigger for daily digest email dispatch
  // Periodically pings /api/daily-digest (from any active screen: 24/7 canteen kiosk tablets or admin screens)
  // so that the exact moment the configured IST dispatch time arrives, the email is dispatched automatically.
  useEffect(() => {
    const pingDigest = async () => {
      // Don't ping if device is offline or screen/document is suspended
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        await fetch('/api/daily-digest', { cache: 'no-store' });
      } catch {
        // silent background ping
      }
    };
    pingDigest();
    const interval = setInterval(pingDigest, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // Browser Desktop Tab Notification Permission (admin only — mobile kiosk cannot use Notification API)
  const requestNotificationPermission = () => {
    if (appModeRef.current === 'kiosk') return;
    if (!('Notification' in window) || typeof Notification !== 'function') return;
    if (Notification.permission === 'default') {
      try {
        Notification.requestPermission();
      } catch (e) {
        console.warn('Notification permission request failed', e);
      }
    }
  };

  const handleNewFeedbackAlert = (entry: FeedbackEntry) => {
    // Never alert on employee kiosk — sound/notification are admin-only
    if (appModeRef.current === 'kiosk' || !activeAdminRef.current) return;

    const currentAdmin = activeAdminRef.current;
    const hasSpecificPlant = Boolean(currentAdmin.plant_id && currentAdmin.plant_id !== 'all');
    const hasSpecificLocation = Boolean(currentAdmin.location && currentAdmin.location !== 'all');

    // Strict location/plant filtering: users ONLY get alerts for their assigned plant/location
    if (hasSpecificPlant) {
      const targetPlant = currentAdmin.plant_id!.toLowerCase();
      const matchId = entry.plant_id?.toLowerCase() === targetPlant;
      const matchCode = entry.plant_code?.toLowerCase() === targetPlant;
      const matchName = entry.plant_name?.toLowerCase() === targetPlant;
      if (!matchId && !matchCode && !matchName) return;
    } else if (hasSpecificLocation) {
      const targetLocation = currentAdmin.location!.trim().toLowerCase();
      const matchLoc = entry.plant_location?.trim().toLowerCase() === targetLocation;
      if (!matchLoc) return;
    } else if (currentAdmin.role !== 'super_admin') {
      return; // No assignment -> no alerts
    }

    try {
      playAlertChime();
    } catch (e) {
      console.warn('Alert chime failed', e);
    }

    setLiveAlerts((prev) => [entry, ...prev.filter((f) => f.id !== entry.id)].slice(0, 8));
    setUnreadCount(prev => prev + 1);

    // Auto-dismiss compact toast after a few seconds
    window.setTimeout(() => {
      setLiveAlerts((prev) => prev.filter((f) => f.id !== entry.id));
    }, 4500);

    try {
      sendDesktopNotification(
        'New Canteen Feedback Submitted!',
        `Ticket #FB-${entry.id.slice(-5).toUpperCase()} rated ${entry.overall_rating} ★ (${entry.plant_name || 'Plant'})`,
        '/pg-logo.png'
      );
    } catch (e) {
      console.warn('Desktop notification failed', e);
    }
  };

  const dismissLiveAlert = (id: string) => {
    setLiveAlerts((prev) => prev.filter((f) => f.id !== id));
  };

  useEffect(() => {
    const initApp = async () => {
      setIsLoading(true);
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const isKioskRoute = urlParams.has('kiosk') || 
                             urlParams.get('mode') === 'kiosk' || 
                             urlParams.has('feedback') ||
                             urlParams.has('plant') ||
                             urlParams.has('plant_id') ||
                             urlParams.has('plantId') ||
                             urlParams.has('code') ||
                             window.location.hash.includes('kiosk') || 
                             window.location.pathname.includes('/kiosk') ||
                             window.location.pathname.includes('/feedback');

        if (isKioskRoute) {
          // Employee QR Code Link -> Clean Employee Feedback Form (Admin Portal button HIDDEN)
          setIsQrKiosk(true);
          setAppMode('kiosk');
          setActiveAdmin(null);
        } else {
          // Check if admin is already logged in (never auto-logout on refresh or idle)
          const existingSession = getCurrentAdminSession();
          if (existingSession) {
            setActiveAdmin(existingSession);
            setAppMode('admin_dashboard');
            setIsQrKiosk(false);
            requestNotificationPermission();
          } else {
            // Default start screen on refresh when not logged in
            setIsQrKiosk(false);
            setAppMode('start_screen');
          }
          await migrateLocalPlantsToApi();
        }

        const [fetchedFeedbacks, fetchedPlants, fetchedSettings, fetchedAdmins, fetchedActions] = await Promise.all([
          fetchFeedbacks(undefined, { migrateLocal: true }),
          fetchPlants(),
          fetchSettings(),
          fetchAdmins(),
          fetchActions(),
        ]);

        setFeedbacks(fetchedFeedbacks);
        setPlants(fetchedPlants);
        setSettings(fetchedSettings);
        setAdminUsers(fetchedAdmins);
        setActions(fetchedActions);
        
        previousFeedbackIdsRef.current = new Set(fetchedFeedbacks.map(f => f.id));
      } catch (err) {
        console.error('Initialization error', err);
      } finally {
        setIsLoading(false);
      }
    };

    initApp();
    // Only ask notification permission on admin portal loads (never on QR/kiosk phone links)
    const bootParams = new URLSearchParams(window.location.search);
    const bootIsKiosk =
      bootParams.has('kiosk') ||
      bootParams.get('mode') === 'kiosk' ||
      bootParams.has('feedback') ||
      bootParams.has('plant') ||
      bootParams.has('plant_id') ||
      bootParams.has('plantId') ||
      bootParams.has('code') ||
      window.location.hash.includes('kiosk') ||
      window.location.pathname.includes('/kiosk') ||
      window.location.pathname.includes('/feedback');
    if (!bootIsKiosk) {
      requestNotificationPermission();
    }
  }, []);

  // Real-time Listener & Polling Engine
  useEffect(() => {
    const unsubscribe = subscribeToRealtimeFeedback((newEntry) => {
      if (!previousFeedbackIdsRef.current.has(newEntry.id)) {
        previousFeedbackIdsRef.current.add(newEntry.id);
        handleNewFeedbackAlert(newEntry);
        setFeedbacks((prev) => [newEntry, ...prev.filter((f) => f.id !== newEntry.id)]);
      }
    });

    const checkAndNotifyNewFeedbacks = (latestList: FeedbackEntry[]) => {
      const knownIds = previousFeedbackIdsRef.current;
      const brandNewEntries = latestList.filter(f => !knownIds.has(f.id));

      if (brandNewEntries.length > 0) {
        brandNewEntries.forEach(item => {
          knownIds.add(item.id);
          handleNewFeedbackAlert(item);
        });
        setFeedbacks(latestList);
      } else {
        setFeedbacks((prev) => {
          const prevMap = new Map(prev.map(p => [p.id, p]));
          const hasChange = latestList.some(item => {
            const old = prevMap.get(item.id);
            return !old || old.action_status !== item.action_status || old.action_taken !== item.action_taken;
          }) || prev.length !== latestList.length;
          return hasChange ? latestList : prev;
        });
      }
    };

    const handleStorageChange = async () => {
      const latest = await fetchFeedbacks(activeFiltersRef.current);
      checkAndNotifyNewFeedbacks(latest);
    };
    window.addEventListener('storage', handleStorageChange);

    // Only poll when an Admin is actively viewing the dashboard (skip hidden tabs & kiosks)
    const pollInterval = setInterval(async () => {
      if (appModeRef.current !== 'admin_dashboard') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const latest = await fetchFeedbacks(activeFiltersRef.current);
      checkAndNotifyNewFeedbacks(latest);
    }, 60000);

    return () => {
      unsubscribe();
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(pollInterval);
    };
  }, []);

  const loadActionsData = async () => {
    try {
      const data = await fetchActions(activeAdmin?.plant_id);
      setActions(data);
    } catch (e) {
      console.warn('Failed to load actions', e);
    }
  };

  const handleManualRefreshData = async () => {
    const latest = await fetchFeedbacks(activeFilters);
    const fetchedPlants = await fetchPlants();
    const fetchedAdmins = await fetchAdmins();
    const fetchedActions = await fetchActions(activeAdmin?.plant_id);
    setFeedbacks(latest);
    setPlants(fetchedPlants);
    setAdminUsers(fetchedAdmins);
    setActions(fetchedActions);
    toast.success(`Data refreshed successfully! (${latest.length} records loaded)`);
  };

  const handleFilterChange = async (filters: FeedbackFilterOptions) => {
    setActiveFilters(filters);
    const updated = await fetchFeedbacks(filters);
    setFeedbacks(updated);
  };

  const handleDeleteEntry = async (id: string) => {
    await deleteFeedbackEntry(id);
    setFeedbacks((prev) => prev.filter((item) => item.id !== id));
  };

  const handleDeleteMultipleEntries = async (ids: string[]) => {
    await deleteMultipleFeedbackEntries(ids);
    setFeedbacks((prev) => prev.filter((item) => !ids.includes(item.id)));
  };

  const handleUpdateEntry = (updated: FeedbackEntry) => {
    setFeedbacks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  };

  const handleAddPlant = async (newPlant: Plant) => {
    const updated = await savePlant(newPlant);
    setPlants(updated);
  };

  const handleUpdatePlant = async (updatedPlant: Plant) => {
    const updated = await updatePlant(updatedPlant);
    setPlants(updated);
  };

  const handleDeletePlant = async (plantId: string) => {
    const updated = await deletePlant(plantId);
    setPlants(updated);
  };

  const handleAddAdminUser = async (newUser: AdminProfile) => {
    const updated = await saveAdminUser(newUser);
    setAdminUsers(updated);
  };

  const handleUpdateAdminUser = async (updatedUser: AdminProfile) => {
    const updated = await updateAdminUser(updatedUser);
    setAdminUsers(updated);
  };

  const handleDeleteAdminUser = async (userId: string): Promise<void> => {
    const updated = await deleteAdminUser(userId);
    setAdminUsers(updated);
  };

  const toggleTheme = () => {
    if (!settings) return;
    const newTheme: 'light' | 'dark' = settings.theme_mode === 'dark' ? 'light' : 'dark';
    const updated: SystemSettings = { ...settings, theme_mode: newTheme };
    setSettings(updated);
  };

  // Strict Plant & Location Access Control: Users strictly ONLY have access to their assigned plant / location
  const effectivePlants = useMemo(() => {
    if (!activeAdmin) return plants;

    const hasSpecificPlant = Boolean(activeAdmin.plant_id && activeAdmin.plant_id !== 'all');
    const hasSpecificLocation = Boolean(activeAdmin.location && activeAdmin.location !== 'all');

    // Unrestricted Super Admin with no specific scope
    if (activeAdmin.role === 'super_admin' && !hasSpecificPlant && !hasSpecificLocation) {
      return plants;
    }

    // 1. Specific Plant Access
    if (hasSpecificPlant) {
      const targetPlantId = activeAdmin.plant_id!.toLowerCase();
      const match = plants.filter(p => 
        p.id.toLowerCase() === targetPlantId || 
        (p.code && p.code.toLowerCase() === targetPlantId) ||
        (p.name && p.name.toLowerCase() === targetPlantId)
      );
      if (match.length > 0) return match;
    }

    // 2. Specific Location Access
    if (hasSpecificLocation) {
      const targetLocation = activeAdmin.location!.trim().toLowerCase();
      return plants.filter(p => p.location && p.location.trim().toLowerCase() === targetLocation);
    }

    // 3. Restricted role with no assignment gets zero plants
    if (activeAdmin.role !== 'super_admin') {
      return [];
    }

    return plants;
  }, [activeAdmin, plants]);

  const effectiveFeedbacks = useMemo(() => {
    if (!activeAdmin) return [];

    const hasSpecificPlant = Boolean(activeAdmin.plant_id && activeAdmin.plant_id !== 'all');
    const hasSpecificLocation = Boolean(activeAdmin.location && activeAdmin.location !== 'all');

    // Unrestricted Super Admin
    if (activeAdmin.role === 'super_admin' && !hasSpecificPlant && !hasSpecificLocation) {
      return feedbacks;
    }

    const allowedPlantIds = new Set(effectivePlants.map(p => p.id.toLowerCase()));
    const allowedPlantCodes = new Set(effectivePlants.map(p => p.code?.toLowerCase()).filter(Boolean));
    const allowedPlantNames = new Set(effectivePlants.map(p => p.name?.toLowerCase()).filter(Boolean));
    const allowedPlantLocations = new Set(effectivePlants.map(p => p.location?.toLowerCase()).filter(Boolean));

    // 1. If assigned to a specific plant:
    if (hasSpecificPlant) {
      const targetPlantId = activeAdmin.plant_id!.toLowerCase();
      return feedbacks.filter((f) => {
        if (f.plant_id && (f.plant_id.toLowerCase() === targetPlantId || allowedPlantIds.has(f.plant_id.toLowerCase()))) return true;
        if (f.plant_code && allowedPlantCodes.has(f.plant_code.toLowerCase())) return true;
        if (f.plant_name && allowedPlantNames.has(f.plant_name.toLowerCase())) return true;
        return false;
      });
    }

    // 2. If assigned to a specific location:
    if (hasSpecificLocation) {
      const targetLocation = activeAdmin.location!.trim().toLowerCase();
      return feedbacks.filter((f) => {
        if (f.plant_location && f.plant_location.trim().toLowerCase() === targetLocation) return true;
        if (f.plant_id && allowedPlantIds.has(f.plant_id.toLowerCase())) return true;
        if (f.plant_name && allowedPlantNames.has(f.plant_name.toLowerCase())) return true;
        if (f.plant_location && allowedPlantLocations.has(f.plant_location.toLowerCase())) return true;
        return false;
      });
    }

    // 3. Fallback for non-super-admin with no assignment
    if (activeAdmin.role !== 'super_admin') {
      return [];
    }

    return feedbacks;
  }, [activeAdmin, feedbacks, effectivePlants]);

  // Strict Action Management access scoping
  const effectiveActions = useMemo(() => {
    if (!activeAdmin) return [];

    const hasSpecificPlant = Boolean(activeAdmin.plant_id && activeAdmin.plant_id !== 'all');
    const hasSpecificLocation = Boolean(activeAdmin.location && activeAdmin.location !== 'all');

    if (activeAdmin.role === 'super_admin' && !hasSpecificPlant && !hasSpecificLocation) {
      return actions;
    }

    const allowedPlantIds = new Set(effectivePlants.map(p => p.id.toLowerCase()));
    const allowedPlantCodes = new Set(effectivePlants.map(p => p.code?.toLowerCase()).filter(Boolean));
    const allowedPlantNames = new Set(effectivePlants.map(p => p.name?.toLowerCase()).filter(Boolean));
    const allowedLocations = new Set(effectivePlants.map(p => p.location?.toLowerCase()).filter(Boolean));
    const allowedFeedbackIds = new Set(effectiveFeedbacks.map(f => f.id));

    return actions.filter((a) => {
      if (a.plant_id && allowedPlantIds.has(a.plant_id.toLowerCase())) return true;
      if (a.plant_name && allowedPlantNames.has(a.plant_name.toLowerCase())) return true;
      if (a.feedback_ids && a.feedback_ids.some(id => allowedFeedbackIds.has(id))) return true;
      return false;
    });
  }, [actions, activeAdmin, effectivePlants, effectiveFeedbacks]);

  const dashboardStats = useMemo(() => {
    return calculateDashboardStats(effectiveFeedbacks);
  }, [effectiveFeedbacks]);

  if (isLoading || !settings) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col items-center justify-center">
        <Loader2 className="w-9 h-9 animate-spin text-emerald-600 mb-3" />
        <span className="text-xs font-bold tracking-wider text-slate-500">Loading Canteen Feedback Portal...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Toaster position="top-right" theme="light" richColors />

      {/* 0. Start Screen View (Clean Start App Button & 4K Logo Animation with Audio) */}
      {appMode === 'start_screen' && (
        <StartScreen
          onComplete={() => {
            const existingSession = getCurrentAdminSession();
            if (existingSession) {
              setActiveAdmin(existingSession);
              setAppMode('admin_dashboard');
              requestNotificationPermission();
            } else {
              setActiveAdmin(null);
              setAppMode('admin_login');
            }
          }}
        />
      )}

      {/* 1. Admin Login View (Main Portal Link default when unauthenticated - MANDATORY OTP VERIFICATION) */}
      {appMode === 'admin_login' && (
        <AdminLogin
          onLoginSuccess={(admin) => {
            setActiveAdmin(admin);
            setAdminSession(admin);
            setAppMode('admin_dashboard');
            requestNotificationPermission();
          }}
          onBackToKiosk={() => {
            setIsQrKiosk(false);
            setActiveAdmin(null);
            setAppMode('kiosk');
          }}
        />
      )}

      {/* 2. Admin Dashboard View (Requires verified Email OTP session) */}
      {appMode === 'admin_dashboard' && activeAdmin && (
        <>
          <LiveFeedbackPopupModal
            alerts={liveAlerts}
            onDismiss={dismissLiveAlert}
            onViewFeed={() => setAdminTab('feed')}
          />

          <AdminLayout
            admin={activeAdmin}
            settings={settings}
            activeTab={adminTab}
            onTabChange={(tab) => {
              const hasSpecificPlant = Boolean(activeAdmin.plant_id && activeAdmin.plant_id.toLowerCase() !== 'all');
              const hasSpecificLocation = Boolean(activeAdmin.location && activeAdmin.location.toLowerCase() !== 'all');
              const isRestricted = activeAdmin.role !== 'super_admin' || hasSpecificPlant || hasSpecificLocation;

              // Restricted Admin cannot access settings, logs, or email_logs
              if (isRestricted && (tab === 'logs' || tab === 'settings' || tab === 'email_logs')) {
                return; // Silently block restricted tabs
              }
              if (tab === 'feed') setUnreadCount(0);
              if (tab === 'actions' || tab === 'action_history' || tab === 'unsatisfied') {
                loadActionsData();
              }
              setAdminTab(tab);
            }}
            unreadCount={unreadCount}
            onLogout={() => {
              setAdminSession(null);
              setActiveAdmin(null);
              setAppMode('admin_login');
            }}
            onSwitchToKiosk={() => { setIsQrKiosk(false); setAppMode('kiosk'); }}
            onToggleTheme={toggleTheme}
            onRefreshData={handleManualRefreshData}
            onToggleFilter={() => setIsHeaderFilterOpen(!isHeaderFilterOpen)}
            isFilterOpen={isHeaderFilterOpen}
            filterCount={effectiveFeedbacks.length}
          >
            {adminTab === 'dashboard' && (
              <DashboardOverview 
                stats={dashboardStats} 
                feedbacks={effectiveFeedbacks} 
                plants={effectivePlants} 
                isFilterOpen={isHeaderFilterOpen}
                onCloseFilter={() => setIsHeaderFilterOpen(false)}
                onUpdateEntry={handleUpdateEntry}
                adminName={activeAdmin?.full_name}
                isItAdmin={activeAdmin?.role === 'super_admin' || activeAdmin?.role === 'it_admin'}
              />
            )}

            {adminTab === 'unsatisfied' && (
              <UnsatisfiedFeedbackView
                feedbacks={effectiveFeedbacks}
                plants={effectivePlants}
                actions={effectiveActions}
                onOpenActionModal={(selectedList) => {
                  setSelectedFeedbacksForAction(selectedList);
                  setEditingActionForModal(null);
                  setIsGlobalActionModalOpen(true);
                }}
              />
            )}

            {adminTab === 'actions' && (
              <ActionManagementView
                feedbacks={effectiveFeedbacks}
                plants={effectivePlants}
                actions={effectiveActions}
                adminName={activeAdmin?.full_name}
                onRefreshActions={loadActionsData}
                onUpdateFeedbackEntry={handleUpdateEntry}
              />
            )}

            {adminTab === 'action_history' && (
              <ActionTakenHistoryView
                actions={effectiveActions}
                plants={effectivePlants}
                currentAdminRole={activeAdmin?.role}
                onEditAction={(action) => {
                  setEditingActionForModal(action);
                  setSelectedFeedbacksForAction([]);
                  setIsGlobalActionModalOpen(true);
                }}
                onRefreshActions={loadActionsData}
              />
            )}

            {adminTab === 'email_logs' && (
              <EmailLogsView
                plants={effectivePlants}
              />
            )}

            {adminTab === 'feed' && (
              <EmployeeFeedView 
                feedbacks={effectiveFeedbacks} 
                plants={effectivePlants}
                admin={activeAdmin}
                onDeleteEntry={handleDeleteEntry}
                onDeleteMultipleEntries={handleDeleteMultipleEntries}
                onUpdateEntry={handleUpdateEntry}
              />
            )}

            {adminTab === 'logs' && (
              <FeedbackTable
                feedbacks={effectiveFeedbacks}
                plants={effectivePlants}
                admin={activeAdmin}
                onFilterChange={handleFilterChange}
                onDeleteEntry={handleDeleteEntry}
                onDeleteMultipleEntries={handleDeleteMultipleEntries}
                onUpdateEntry={handleUpdateEntry}
              />
            )}

            {adminTab === 'settings' && (
              <SettingsPage
                settings={settings}
                plants={plants}
                adminUsers={adminUsers}
                currentAdmin={activeAdmin}
                onUpdateSettings={setSettings}
                onAddPlant={handleAddPlant}
                onUpdatePlant={handleUpdatePlant}
                onDeletePlant={handleDeletePlant}
                onAddAdminUser={handleAddAdminUser}
                onUpdateAdminUser={handleUpdateAdminUser}
                onDeleteAdminUser={handleDeleteAdminUser}
              />
            )}
          </AdminLayout>

          {/* Global Action Management Modal */}
          <ActionManagementModal
            isOpen={isGlobalActionModalOpen}
            onClose={() => setIsGlobalActionModalOpen(false)}
            selectedFeedbacks={selectedFeedbacksForAction}
            plants={effectivePlants}
            adminName={activeAdmin?.full_name}
            existingAction={editingActionForModal}
            onActionSaved={() => {
              loadActionsData();
              handleManualRefreshData();
            }}
          />
        </>
      )}

      {/* 3. Employee Feedback Form View (Public QR Code Link view) */}
      {appMode === 'kiosk' && (
        <div className="relative min-h-screen flex flex-col justify-between">
          <FeedbackFlow
            plants={plants}
            settings={settings}
            onBackToDashboard={activeAdmin ? () => setAppMode('admin_dashboard') : undefined}
            onOpenAdminLogin={isQrKiosk ? undefined : () => setAppMode('admin_login')}
          />
        </div>
      )}
    </div>
  );
};
