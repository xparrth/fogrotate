export type SlotStatus = 'scheduled' | 'delayed' | 'recovered' | 'rescheduled'

export type ConsentState = 'pending' | 'approved' | 'declined'

export interface Appointment {
  id: string
  studentName: string
  rollNumber: string
  purpose: string
  slotTime: string
  availableSlots: string[]
  status: SlotStatus
  delayReason?: string
}

export interface CycleEdge {
  fromId: string
  toId: string
  fromName: string
  toName: string
  fromSlot: string
  targetSlot: string
}

export interface ExchangeProposal {
  id: string
  cycleIds: string[]
  edges: CycleEdge[]
  consents: Record<string, ConsentState>
  recoveredCount: number
  createdAt: string
  invitations?: Record<string, string>
  status: 'pending' | 'committed' | 'aborted'
}

export interface WeatherInfo {
  city: string
  visibilityMeters: number
  temperatureC: number
  fogSeverity: 'clear' | 'moderate' | 'dense'
  updatedAt: string
  source: 'open-meteo' | 'simulated'
}

export interface TransactionLog {
  id: string
  timestamp: string
  type: 'PROPOSAL' | 'CONSENT' | 'ATOMIC_COMMIT' | 'ROLLBACK' | 'WEATHER'
  message: string
  txId?: string
}

export const ALL_SLOTS = [
  '09:00 AM',
  '09:20 AM',
  '09:40 AM',
  '10:00 AM',
  '10:20 AM',
  '10:40 AM',
]

export const INITIAL_APPOINTMENTS: Appointment[] = [
  {
    id: 'apt-1',
    studentName: 'Aarav Sharma',
    rollNumber: '2025IMG014',
    purpose: 'Document Verification',
    slotTime: '09:00 AM',
    availableSlots: ['09:00 AM', '09:40 AM'],
    status: 'scheduled',
  },
  {
    id: 'apt-2',
    studentName: 'Diya Nair',
    rollNumber: '2025BEE029',
    purpose: 'Scholarship Clearance',
    slotTime: '09:20 AM',
    availableSlots: ['09:00 AM', '09:20 AM'],
    status: 'scheduled',
  },
  {
    id: 'apt-3',
    studentName: 'Kabir Verma',
    rollNumber: '2025BMS041',
    purpose: 'Transcript Attestation',
    slotTime: '09:40 AM',
    availableSlots: ['09:20 AM', '09:40 AM'],
    status: 'scheduled',
  },
  {
    id: 'apt-4',
    studentName: 'Meera Iyer',
    rollNumber: '2025IMG052',
    purpose: 'Hostel Allotment',
    slotTime: '10:00 AM',
    availableSlots: ['10:00 AM', '10:40 AM'],
    status: 'scheduled',
  },
  {
    id: 'apt-5',
    studentName: 'Rohan Malhotra',
    rollNumber: '2025BCS019',
    purpose: 'ID Card Reissue',
    slotTime: '10:20 AM',
    availableSlots: ['10:00 AM', '10:20 AM'],
    status: 'scheduled',
  },
  {
    id: 'apt-6',
    studentName: 'Ananya Joshi',
    rollNumber: '2025BCS088',
    purpose: 'Bonafide Certificate',
    slotTime: '10:40 AM',
    availableSlots: ['10:20 AM', '10:40 AM'],
    status: 'scheduled',
  },
]
