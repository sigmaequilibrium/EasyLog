import { TripReason, WorkProfileType, WorkProfileConfig } from '../types';
import { getStoredHomeWorkConfig } from './locationConfigService';

export const STORAGE_KEY_WORK_PROFILE = 'easylog_work_profile_config';

export interface ProfileMetadata {
  type: WorkProfileType;
  title: string;
  badge: string;
  description: string;
  isItinerantByDefault: boolean;
  reasons: string[];
}

export const WORK_PROFILES_METADATA: Record<WorkProfileType, ProfileMetadata> = {
  disability_support: {
    type: 'disability_support',
    title: 'Disability Support Worker (NDIS)',
    badge: 'NDIS / Support',
    description: 'Direct care, community participation, participant transport, and inter-client travel.',
    isItinerantByDefault: true,
    reasons: [
      'Client Community Access & Social Support',
      'Client Medical & Healthcare Transport',
      'Client Grocery Shopping & Essential Errands',
      'Client In-Home Support & Daily Living Visit',
      'Travel Between Clients (Inter-Client Shift Travel)',
      'Client Recreational & Sports Outing',
      'Participant Education / Day Program Transport',
      'NDIS Support Coordination / Case Meeting',
      'Staff Training, Supervision & Team Meeting',
      'Client Emergency / Unplanned Support Transport',
      'Shift Handover & Participant Transit'
    ]
  },
  aged_care: {
    type: 'aged_care',
    title: 'Aged Care & Home Care Worker',
    badge: 'Home Care',
    description: 'In-home care visits, medication assistance, and recipient appointments.',
    isItinerantByDefault: true,
    reasons: [
      'Home Care Client Visit & Daily Living Support',
      'Medication & Pharmacy Run',
      'Client Medical / Specialist Appointment Transport',
      'Companion Grocery Shopping & Errands',
      'Travel Between Care Recipients (Consecutive Shifts)',
      'Care Plan Review & Family Consultation',
      'Day Respite Centre Transport',
      'Depot / Office Supplies Restock'
    ]
  },
  allied_health: {
    type: 'allied_health',
    title: 'Allied Health & Community Nurse',
    badge: 'Allied Health',
    description: 'Mobile physiotherapy, occupational therapy, nursing visits, and clinical home therapy.',
    isItinerantByDefault: true,
    reasons: [
      'Home Health Patient Clinical Visit',
      'Mobile Therapy Session (OT / Physio / Speech)',
      'Equipment Assessment & Setup',
      'Travel Between Patient Homes',
      'Hospital Discharge Home Assessment',
      'Multidisciplinary Case Conference',
      'Clinical Supplies / Pathology Drop-off'
    ]
  },
  trades: {
    type: 'trades',
    title: 'Trades & Mobile Maintenance',
    badge: 'Trades & Services',
    description: 'Electricians, plumbers, builders, field technicians, and maintenance contractors.',
    isItinerantByDefault: true,
    reasons: [
      'Client Job Site / Repair Work',
      'Trade Suppliers / Hardware Pickup',
      'Site Inspection & Quote Measurement',
      'Travel Between Consecutive Job Sites',
      'Emergency Callout & Urgent Repair',
      'Depot / Tool & Equipment Restock',
      'Council / Certifier Inspection'
    ]
  },
  delivery: {
    type: 'delivery',
    title: 'Courier, Delivery & Logistics',
    badge: 'Logistics',
    description: 'Courier routes, multi-drop deliveries, parcel distribution, and urgent runs.',
    isItinerantByDefault: true,
    reasons: [
      'Multi-Drop Delivery Route',
      'Depot Pickup & Van Loading',
      'Urgent Same-Day Express Courier Run',
      'Return to Hub / Warehouse',
      'Customer Signature & Special Delivery',
      'Vehicle Maintenance & Fuel Run'
    ]
  },
  sales_consulting: {
    type: 'sales_consulting',
    title: 'Mobile Sales, Real Estate & Consulting',
    badge: 'Sales & Consulting',
    description: 'Client presentations, property inspections, sales calls, and corporate meetings.',
    isItinerantByDefault: false,
    reasons: [
      'Client Meeting & Pitch Presentation',
      'Property Inspection / Appraisal',
      'Prospective Client Consultation',
      'Travel Between Client Sites',
      'Open for Inspection / Auction Transit',
      'Contract Signing & Key Handover',
      'Industry Networking & Conference'
    ]
  },
  general: {
    type: 'general',
    title: 'General Mobile / Business Worker',
    badge: 'General Business',
    description: 'General travel for client meetings, business errands, and multi-site operations.',
    isItinerantByDefault: false,
    reasons: [
      'Client Site Visit & Meeting',
      'Business Errand & Office Supplies',
      'Travel Between Workplaces / Branches',
      'Training, Seminar & Workshop',
      'Customer Support & Service Call',
      'Banking & Business Administrative Travel'
    ]
  }
};

/**
 * Creates default reason objects from a list of label strings
 */
export function createReasonsFromList(labels: string[], category: string): TripReason[] {
  return labels.map((label, idx) => ({
    id: `preset-${category}-${idx}-${label.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 20)}`,
    label,
    isEnabled: true, // Default ticked
    isCustom: false,
    category
  }));
}

/**
 * Generates the default configuration. Defaults to Disability Support Worker!
 */
export function getDefaultWorkProfileConfig(): WorkProfileConfig {
  const meta = WORK_PROFILES_METADATA.disability_support;
  return {
    profileType: 'disability_support',
    reasons: createReasonsFromList(meta.reasons, 'Disability Support'),
    itinerantWorkerMode: false
  };
}

/**
 * Loads stored work profile config from localStorage or returns default
 */
export function getStoredWorkProfileConfig(): WorkProfileConfig {
  if (typeof window === 'undefined') return getDefaultWorkProfileConfig();
  try {
    const raw = localStorage.getItem(STORAGE_KEY_WORK_PROFILE);
    if (raw) {
      const parsed: WorkProfileConfig = JSON.parse(raw);
      if (parsed && parsed.profileType && Array.isArray(parsed.reasons)) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Error reading stored work profile config', e);
  }
  // The home settings can have the mode already
  return { ...getDefaultWorkProfileConfig(), itinerantWorkerMode: getStoredHomeWorkConfig().itinerantWorkerMode };
}

/**
 * Saves work profile config to localStorage and dispatches a broadcast event
 */
export function saveWorkProfileConfig(config: WorkProfileConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_WORK_PROFILE, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent('easylog_work_profile_updated', { detail: config }));

    // Also sync itinerantWorkerMode into easylog_home_work_config if set
    try {
      const hwRaw = localStorage.getItem('easylog_home_work_config') || localStorage.getItem('snaplog_home_work_config');
      if (hwRaw) {
        const hw = JSON.parse(hwRaw);
        if (hw.itinerantWorkerMode !== config.itinerantWorkerMode) {
          hw.itinerantWorkerMode = config.itinerantWorkerMode;
          localStorage.setItem('easylog_home_work_config', JSON.stringify(hw));
          window.dispatchEvent(new CustomEvent('easylog_homework_updated', { detail: hw }));
        }
      }
    } catch {}
  } catch (e) {
    console.error('Error saving work profile config', e);
  }
}

/**
 * Gets only the enabled (ticked) trip reasons for quick-selection in modals
 */
export function getEnabledTripReasons(): TripReason[] {
  const config = getStoredWorkProfileConfig();
  const enabled = config.reasons.filter(r => r.isEnabled);
  // If user disabled all reasons, fallback to first 4 so the UI always has quick choices
  return enabled.length > 0 ? enabled : config.reasons.slice(0, 4);
}

/**
 * Switches the active work profile, optionally preserving existing custom reasons.
 * Another work type brings its own itinerant mode. The same one again only brings its reasons back.
 */
export function switchWorkProfile(
  newType: WorkProfileType,
  preserveCustom: boolean = true
): WorkProfileConfig {
  const current = getStoredWorkProfileConfig();
  const meta = WORK_PROFILES_METADATA[newType] || WORK_PROFILES_METADATA.disability_support;

  const newPresetReasons = createReasonsFromList(meta.reasons, meta.title);
  const customReasons = preserveCustom ? current.reasons.filter(r => r.isCustom) : [];

  const updatedConfig: WorkProfileConfig = {
    profileType: newType,
    reasons: [...newPresetReasons, ...customReasons],
    itinerantWorkerMode: newType === current.profileType ? current.itinerantWorkerMode : meta.isItinerantByDefault
  };

  saveWorkProfileConfig(updatedConfig);
  return updatedConfig;
}

/**
 * Toggles the enabled checkbox for a specific trip reason
 */
export function toggleTripReasonEnabled(reasonId: string, isEnabled: boolean): WorkProfileConfig {
  const config = getStoredWorkProfileConfig();
  const updatedReasons = config.reasons.map(r => 
    r.id === reasonId ? { ...r, isEnabled } : r
  );
  const updated: WorkProfileConfig = {
    ...config,
    reasons: updatedReasons
  };
  saveWorkProfileConfig(updated);
  return updated;
}

/**
 * Adds a new custom user trip reason
 */
export function addCustomTripReason(label: string): WorkProfileConfig {
  const clean = label.trim();
  if (!clean) return getStoredWorkProfileConfig();

  const config = getStoredWorkProfileConfig();
  const newReason: TripReason = {
    id: `custom-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    label: clean,
    isEnabled: true, // Ticked by default
    isCustom: true,
    category: 'Custom'
  };

  const updated: WorkProfileConfig = {
    ...config,
    reasons: [newReason, ...config.reasons]
  };
  saveWorkProfileConfig(updated);
  return updated;
}

/**
 * Deletes a custom trip reason
 */
export function deleteCustomTripReason(reasonId: string): WorkProfileConfig {
  const config = getStoredWorkProfileConfig();
  const updated: WorkProfileConfig = {
    ...config,
    reasons: config.reasons.filter(r => r.id !== reasonId)
  };
  saveWorkProfileConfig(updated);
  return updated;
}

/**
 * Updates the itinerant worker mode flag
 */
export function setItinerantWorkerMode(enabled: boolean): WorkProfileConfig {
  const config = getStoredWorkProfileConfig();
  const updated: WorkProfileConfig = {
    ...config,
    itinerantWorkerMode: enabled
  };
  saveWorkProfileConfig(updated);
  return updated;
}
