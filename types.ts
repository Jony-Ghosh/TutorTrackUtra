
export interface Session {
  teacherId: string;
}

export interface UserProfile {
  uid: string;
  coins: number;
  coinLastReset: string | null; // ISO string
  lastLoginDate: string | null; // YYYY-MM-DD
  loginStreak: number;
  monthlyLoginDays: string[]; // array of YYYY-MM-DD strings
  isPremium: boolean;
  premiumExpiry: string | null; // ISO string
  referralCode: string;
  referralUsedBy: string[]; // array of uids (max 3)
  referralBonusCount: number; // max 3
}

export interface PendingPayment {
  id: string;
  userId: string;
  transactionId: string;
  amount: number;
  plan: 'monthly' | 'yearly';
  submittedAt: string; // ISO string
  status: 'pending' | 'approved';
}

export interface Lecture {
  id: string;
  cycleNum: number;
  lectureNum: number;
  date: string;
  day: string;
  notes?: string;
}

export interface NotificationConfig {
  enabled: boolean;
  time: string;
  frequency: 'daily' | 'weekly' | 'everyNDays' | 'custom';
  intervalDays: number;
  weeklyDay: number;
  daysOfWeek: number[];
  startDate?: string;
  lastReminderDate?: string;
}

export interface Student {
  id: string;
  type: 'single' | 'batch';
  name: string;
  members?: string[];
  // Optional contact emails (used for cycle-completion auto emails)
  studentEmail?: string;
  guardianEmail?: string;

  // Public read-only link id (share this with student/guardian)
  publicId?: string;

  // Backend marks last cycle number that has already triggered auto email
  lastEmailedCycle?: number;
  target: number;
  currentCount: number;
  cycleCount: number;
  history: Lecture[];
  notification: NotificationConfig;
  createdAt: string;
}

export interface Payment {
  id: string;
  kind: 'single_cycle' | 'batch_daily';
  studentId: string;
  studentName: string;
  memberName?: string;
  cycle?: number;
  paidAt: string;
  dateISO: string;
  paidMonth?: string;
}

export interface DBMeta {
  teacherId: string;
  teacherName: string;
  profilePhoto?: string;
  whatsappNumber?: string;
  createdAt: string;
  updatedAt: string;
  globalReminderEnabled: boolean;
  globalReminderTime: string;
  fcmToken?: string;
}

export interface DB {
  meta: DBMeta;
  students: Student[];
  payments: Payment[];
}
