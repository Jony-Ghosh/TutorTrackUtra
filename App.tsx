import React, { useEffect, useMemo, useRef, useState } from 'react';
import { 
  loadDB, 
  saveDB, 
  loadSession, 
  saveSession, 
  clearSession, 
  getStoredHash,
  saveStoredHash,
  loadPublicStudent
} from './services/storage.js';
import { 
  DB, 
  Session, 
  Student, 
  NotificationConfig,
  UserProfile,
} from './types.js';
import { 
  deepClone, 
  sanitizeTeacherId, 
  uid, 
  formatISODate, 
  dayNameFromISO, 
  sha256, 
  clampInt
} from './utils.js';
import { Icon } from './components/Icons.js';
import { ToastStack, Modal, Field } from './components/Common.js';
import { LoginScreen } from './components/LoginScreen.js';
import { usePWAInstall } from './hooks/usePWAInstall.js';
import { auth, messaging } from './services/firebase.js';
import { getToken } from 'firebase/messaging';
import { CoinAnimation } from './components/CoinAnimation.js';
import { PremiumModal } from './components/PremiumModal.js';
import { AdminPanel } from './components/AdminPanel.js';
import {
  loadUserProfile,
  checkAndAwardDailyLogin,
  checkPremiumStatus,
  applyReferralCode,
} from './services/premium.js';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
} from 'firebase/auth';

const ADMIN_UID = 'Xwi2CVV1D0a5mXJxwrPBcdsFPZr2';

const MONTHS = [
  "January", "February", "March", "April", "May", "June", 
  "July", "August", "September", "October", "November", "December"
];

const DAYS_OF_WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function normalizeStudentNotification(n: any, todayISO: string): NotificationConfig {
  const base = n || {};
  return {
    enabled: typeof base.enabled === 'boolean' ? base.enabled : true,
    time: base.time || "21:30",
    frequency: base.frequency || "daily",
    intervalDays: clampInt(base.intervalDays || 2, 1, 365),
    weeklyDay: typeof base.weeklyDay === "number" ? base.weeklyDay : 1,
    daysOfWeek: Array.isArray(base.daysOfWeek) ? base.daysOfWeek : [1,2,3,4,5],
    startDate: base.startDate || todayISO,
  };
}

const App: React.FC = () => {
  const [toasts, setToasts] = useState<any[]>([]);
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [db, setDb] = useState<DB | null>(null);
  const [tab, setTab] = useState("home");
  const [viewingStudentId, setViewingStudentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [logSearchTerm, setLogSearchTerm] = useState("");

  // Premium system state
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [showCoinAnim, setShowCoinAnim] = useState(false);
  const [premiumModalOpen, setPremiumModalOpen] = useState(false);

  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [logLectureFor, setLogLectureFor] = useState<string | null>(null);
  const [editLectureFor, setEditLectureFor] = useState<{studentId: string, lecture: any} | null>(null);
  const [exportChoiceFor, setExportChoiceFor] = useState<Student | null>(null);
  const [notificationFor, setNotificationFor] = useState<Student | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { isInstallable, installPWA } = usePWAInstall();

  const pushToast = (type: string, title: string, message?: string, ttl = 2600) => {
    const id = uid("toast");
    setToasts((prev) => [{ id, type, title, message }, ...prev].slice(0, 5));
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), ttl);
  };

  const requestNotificationPermission = async () => {
    if (!messaging) throw new Error('Push messaging is not supported in this browser.');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        throw new Error('Notification permission was denied. Please allow notifications in your browser settings.');
      }
      const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
      const token = await getToken(messaging, {
        serviceWorkerRegistration: registration
      });
      if (!token) throw new Error('Could not retrieve FCM token. Please check your network and try again.');
      return token;
    } catch(e: any) {
      if (e?.message) throw e;
      throw new Error('Failed to set up push notifications: ' + String(e));
    }
  };

  // Firebase Auth session bridge
  useEffect(() => {
    // Handle redirect-based Google sign-in on mobile browsers
    getRedirectResult(auth).catch(() => {});

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        const tid = sanitizeTeacherId(user.email || user.uid);
        const s: Session = { teacherId: tid };
        saveSession(s);
        setSession(s);
        setFirebaseUid(user.uid);

        // Load / create user premium profile
        try {
          const profile = await loadUserProfile(user.uid);
          setUserProfile(profile);

          // Award daily login coins
          const result = await checkAndAwardDailyLogin(user.uid);
          setUserProfile(result.updatedProfile);
          if (result.coinsAwarded) {
            setShowCoinAnim(true);
          }
          if (result.premiumUnlocked) {
            pushToast('success', '🎉 Premium আনলক!', 'তুমি এই মাসে ১৫ দিন লগিন করেছ! ১ মাসের Premium আনলক হয়েছে!');
          }
        } catch (e) {
          console.warn('Premium profile error:', e);
        }
      }
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    async function initDB() {
      if (session?.teacherId) {
        setLoading(true);
        try {
          const data = await loadDB(session.teacherId);
          
          // Optionally grab generic token if they already enabled
          if (Notification.permission === 'granted' && messaging) {
            getToken(messaging).then(t => {
               if (t && data.meta.fcmToken !== t) {
                  data.meta.fcmToken = t;
                  saveDB(session.teacherId, data).catch(()=>{});
               }
               setDb(data);
            }).catch(() => setDb(data));
          } else {
             setDb(data);
          }
        } catch (e) {
          pushToast("error", "Sync Error", "Could not load cloud data.");
        } finally {
          setLoading(false);
        }
      } else {
        setDb(null);
        setLoading(false);
      }
    }
    initDB();
  }, [session?.teacherId]);

  async function updateDB(mutator: (draft: DB) => void) {
    if (!session?.teacherId || !db) return;
    const draft = deepClone(db);
    mutator(draft);
    setDb(draft); 
    try {
      await saveDB(session.teacherId, draft);
    } catch (e) {
      pushToast("error", "Cloud Sync Failed", "Saved locally but failed to reach cloud.");
    }
  }

  const handleLogin = async (email: string, pass: string) => {
    const tid = sanitizeTeacherId(email);
    try {
      const cred = await signInWithEmailAndPassword(auth, email, pass);
      const s: Session = { teacherId: sanitizeTeacherId(cred.user.email || cred.user.uid) };
      saveSession(s);
      setSession(s);
      pushToast("success", "Welcome Back!");
      return;
    } catch (e: any) {
      // Backward compatibility: legacy PIN/hash system (older TutorTrack builds)
      // If it matches, we auto-migrate into Firebase Auth.
      const code = e?.code || "";
      if (code === "auth/user-not-found") {
        const hash = await sha256(`${tid}:${pass}`);
        const storedHash = await getStoredHash(tid);
        if (!storedHash) throw new Error("Account not found. Please register first.");
        if (storedHash !== hash) throw new Error("Incorrect password.");
        await createUserWithEmailAndPassword(auth, email, pass);
        const s: Session = { teacherId: tid };
        saveSession(s);
        setSession(s);
        pushToast("success", "Migrated & Logged in", "Your account is now using Firebase Auth.");
        return;
      }
      throw e;
    }
  };

  const handleRegister = async (email: string, pass: string, whatsapp: string = "", name: string = "", referralCode?: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    const tid = sanitizeTeacherId(email);
    // Also write legacy hash for compatibility with any old deployments
    try {
      const hash = await sha256(`${tid}:${pass}`);
      await saveStoredHash(tid, hash);
    } catch {
      // ignore
    }
    const s: Session = { teacherId: tid };
    saveSession(s);
    setSession(s);
    setFirebaseUid(cred.user.uid);

    const initialDb: DB = {
      meta: {
        teacherId: tid,
        teacherName: name,
        whatsappNumber: whatsapp,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        globalReminderEnabled: true,
        globalReminderTime: "21:30"
      },
      students: [],
      payments: []
    };
    setDb(initialDb);
    try {
      await saveDB(tid, initialDb);
    } catch(e) {
      console.error("Failed to save initial DB", e);
    }

    // Create premium profile with referral code
    try {
      const profile = await loadUserProfile(cred.user.uid);
      setUserProfile(profile);
      // Apply referral code if provided
      if (referralCode) {
        const refResult = await applyReferralCode(cred.user.uid, referralCode);
        if (refResult.success) {
          pushToast('success', '🎉 Referral Applied!', refResult.message);
        } else {
          pushToast('info', 'Referral Info', refResult.message);
        }
        // Reload profile to reflect premium changes
        const updatedProfile = await loadUserProfile(cred.user.uid);
        setUserProfile(updatedProfile);
      }
    } catch (e) {
      console.warn('Premium profile setup error:', e);
    }

    pushToast("success", "Account Created!");
  };

  const handleGoogleLogin = async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      const cred = await signInWithPopup(auth, provider);
      const s: Session = { teacherId: sanitizeTeacherId(cred.user.email || cred.user.uid) };
      saveSession(s);
      setSession(s);
      pushToast("success", "Logged in with Google");
    } catch (e: any) {
      // Popup often fails on mobile; fall back to redirect
      const msg = String(e?.message || "").toLowerCase();
      if (msg.includes("popup") || e?.code === "auth/popup-blocked") {
        await signInWithRedirect(auth, provider);
        return;
      }
      throw e;
    }
  };

  const handleForgotPassword = async (email: string) => {
    const clean = String(email || "").trim();
    if (!clean) throw new Error("Enter your email first.");
    await sendPasswordResetEmail(auth, clean, { url: window.location.origin });
    pushToast(
      "success",
      "Reset email sent",
      `Check ${clean} for the password reset link.`
    );
  };

  function handleLogout() {
    clearSession(); setSession(null); setViewingStudentId(null); setTab("home"); setSettingsOpen(false);
    setFirebaseUid(null); setUserProfile(null);
    pushToast("info", "Logged out");
  }

  const handleExportPDF = (student: Student, cycle: number) => {
    if (!db) return;
    const jspdfNS = (window as any).jspdf;
    if (!jspdfNS?.jsPDF) {
      pushToast("error", "PDF Export Failed", "jsPDF library not found. Please refresh the page.");
      return;
    }
    const { jsPDF } = jspdfNS;
    const doc = new jsPDF();
    const cycleHistory = student.history.filter(h => h.cycleNum === cycle);
    const teacherName = db.meta.teacherName || "Tutor";
    
    doc.setFontSize(22);
    doc.setTextColor(14, 165, 233);
    doc.text("Tutor Track Report", 14, 20);
    
    doc.setFontSize(12);
    doc.setTextColor(100);
    doc.text(`Tutor: ${teacherName}`, 14, 30);
    doc.text(`Student: ${student.name} (${student.type.toUpperCase()})`, 14, 37);
    doc.text(`Cycle Number: ${cycle}`, 14, 44);
    doc.text(`Total Lectures: ${cycleHistory.length}`, 14, 51);
    doc.text(`Report Generated: ${new Date().toLocaleString()}`, 14, 58);

    const tableData = cycleHistory.map(h => [h.lectureNum, h.date, h.day, h.notes || "-"]);
    // jsPDF-AutoTable attaches itself to the jsPDF instance as doc.autoTable
    (doc as any).autoTable({ 
      startY: 65, 
      head: [['#', 'Date', 'Day', 'Lecture Notes / Topics Covered']], 
      body: tableData, 
      theme: 'striped',
      headStyles: { fillStyle: [14, 165, 233] },
      styles: { fontSize: 10 }
    });
    
    doc.save(`TutorTrack_${student.name.replace(/\s+/g, '_')}_Cycle${cycle}.pdf`);
    setExportChoiceFor(null); 
    pushToast("success", "PDF Exported Successfully");
  };

  const filteredStudents = useMemo(() => {
    if (!db) return [];
    if (!searchTerm.trim()) return db.students;
    const low = searchTerm.toLowerCase();
    return db.students.filter(s => s.name.toLowerCase().includes(low));
  }, [db, searchTerm]);

  const filteredLogs = useMemo(() => {
    if (!db) return [];
    const allLogs = db.students.flatMap(s => s.history.map(h => ({...h, studentName: s.name})));
    if (!logSearchTerm.trim()) return allLogs.sort((a,b) => b.date.localeCompare(a.date)).slice(0, 50);
    const low = logSearchTerm.toLowerCase();
    return allLogs.filter(l => 
      l.studentName.toLowerCase().includes(low) || 
      l.notes?.toLowerCase().includes(low) || 
      l.date.includes(low)
    ).sort((a,b) => b.date.localeCompare(a.date));
  }, [db, logSearchTerm]);

  // Admin panel route
  const isAdminRoute = typeof window !== 'undefined' && window.location.pathname === '/admin';
  if (isAdminRoute) {
    return (
      <AdminPanel currentUid={firebaseUid ?? (auth.currentUser?.uid ?? null)} />
    );
  }

  // Public read-only student view (no login required)
  const publicMatch = typeof window !== 'undefined' ? window.location.pathname.match(/^\/s\/([^\/]+)$/) : null;
  const publicId = publicMatch?.[1] || null;
  if (!session?.teacherId && publicId) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <PublicStudentView publicId={publicId} />
        <ToastStack toasts={toasts} />
      </div>
    );
  }

  if (!session?.teacherId) return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <LoginScreen
        onLogin={handleLogin}
        onRegister={handleRegister}
        onGoogleLogin={handleGoogleLogin}
        onForgotPassword={handleForgotPassword}
      />
      <ToastStack toasts={toasts} />
    </div>
  );
  if (loading || !db) return <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-sky-500 font-bold animate-pulse">Syncing with Google Firebase...</div>;

  const currentViewingStudent = db.students.find(s => s.id === viewingStudentId) || null;

  const isPremium = checkPremiumStatus(userProfile);

  return (
    <div className="min-h-screen pb-24 bg-slate-950 text-slate-100 selection:bg-sky-500/30">
      <ToastStack toasts={toasts} />
      {showCoinAnim && <CoinAnimation onDone={() => setShowCoinAnim(false)} />}
      {premiumModalOpen && firebaseUid && (
        <PremiumModal
          open={premiumModalOpen}
          onClose={() => setPremiumModalOpen(false)}
          userProfile={userProfile}
          uid={firebaseUid}
          onProfileUpdate={setUserProfile}
          onToast={pushToast}
        />
      )}
      
      <div className="sticky top-0 z-50 border-b border-slate-900 bg-slate-950/85 backdrop-blur-md px-4 py-3 flex justify-between items-center">
        <div className="flex items-center gap-3 cursor-pointer" onClick={() => {setTab("home"); setViewingStudentId(null);}}>
          {db.meta.profilePhoto ? (
            <img
              src={db.meta.profilePhoto}
              alt="Profile"
              className="h-9 w-9 rounded-xl object-cover ring-2 ring-sky-500/50 shadow-lg shadow-sky-600/20"
            />
          ) : (
            <div className="h-9 w-9 rounded-xl bg-sky-600 flex items-center justify-center font-bold text-white shadow-lg shadow-sky-600/20">T</div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-black tracking-tight text-white uppercase tracking-widest">Tutor Track</div>
            <div className="truncate text-[10px] font-black uppercase tracking-[0.25em] text-slate-400 mt-0.5">
              {(db.meta.teacherName || sanitizeTeacherId(session.teacherId))}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Coin balance chip */}
          {userProfile && (
            <button
              onClick={() => setPremiumModalOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/20 hover:bg-amber-500/20 transition-colors"
            >
              <span style={{ fontSize: '14px' }}>🪙</span>
              <span className="text-[11px] font-black text-amber-400">{userProfile.coins}</span>
            </button>
          )}
          {isPremium && (
            <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-500/10 border border-violet-500/20">
              <span style={{ fontSize: '12px' }}>💎</span>
              <span className="text-[10px] font-black text-violet-400">PRO</span>
            </div>
          )}
          <button onClick={() => setSettingsOpen(true)} className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:bg-slate-800 transition-colors"><Icon name="list" /></button>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 mt-6">
        {viewingStudentId && currentViewingStudent ? (
          <StudentDetailPage 
            student={currentViewingStudent} 
            onBack={() => setViewingStudentId(null)}
            onLogLecture={() => setLogLectureFor(currentViewingStudent.id)}
            onEditLecture={(sid: string, lec: any) => setEditLectureFor({studentId: sid, lecture: lec})}
            onExportPDF={() => {
              if (!isPremium) { setPremiumModalOpen(true); return; }
              setExportChoiceFor(currentViewingStudent);
            }}
            isPremium={isPremium}
            onOpenPremium={() => setPremiumModalOpen(true)}
            onNotification={() => setNotificationFor(currentViewingStudent)}
            onUndoLecture={(sid: string, lid: string) => {
              if (confirm("Undo this log?")) {
                updateDB(draft => {
                  const s = draft.students.find(x => x.id === sid);
                  if (s) { s.history = s.history.filter(h => h.id !== lid); s.currentCount = s.history.filter(h => h.cycleNum === s.cycleCount).length; }
                });
                pushToast("info", "Lecture removed");
              }
            }}
            onDelete={() => {
              if (confirm(`Delete ${currentViewingStudent.name}?`)) {
                updateDB(draft => { draft.students = draft.students.filter(x => x.id !== viewingStudentId); });
                setViewingStudentId(null);
                pushToast("info", "Student deleted");
              }
            }}
            onStartNextCycle={() => {
              updateDB(draft => {
                const s = draft.students.find(x => x.id === viewingStudentId);
                if (s) { s.cycleCount++; s.currentCount = 0; }
              });
              pushToast("success", "New cycle initialized");
            }}
          />
        ) : tab === "home" ? (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {isInstallable && (
              <button 
                onClick={installPWA}
                className="w-full py-4 mb-2 rounded-2xl border border-sky-500/50 bg-sky-600/20 text-sky-400 hover:bg-sky-600/30 transition-all flex items-center justify-center gap-3 shadow-[0_0_20px_rgba(14,165,233,0.3)] group"
              >
                <Icon name="download" className="h-5 w-5 animate-bounce" />
                <span className="font-black uppercase tracking-widest text-[11px]">Download Tutor Track App</span>
              </button>
            )}
            <button onClick={() => setAddStudentOpen(true)} className="w-full py-8 rounded-[2.5rem] border border-sky-500/20 bg-sky-600/5 text-sky-400 hover:bg-sky-600/10 transition-all flex items-center justify-center gap-4 group">
              <div className="p-3 rounded-2xl bg-sky-600 text-white shadow-lg shadow-sky-600/30 group-hover:scale-110 transition-transform"><Icon name="plus" /></div>
              <span className="font-bold uppercase tracking-widest text-sm">Enroll New Student</span>
            </button>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="list" className="h-4 w-4" /></span>
              <input value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Search students..." className="w-full pl-11 pr-4 py-4 rounded-2xl bg-slate-900 border border-slate-800 outline-none focus:border-sky-500 transition-colors text-white" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredStudents.length === 0 ? <p className="col-span-full text-center py-20 text-slate-600 text-sm font-medium">No students found.</p> :
                filteredStudents.map(s => (
                  <div key={s.id} className="p-6 rounded-[2rem] border border-slate-800/50 bg-slate-900/40 hover:bg-slate-900 transition-all cursor-pointer group" onClick={() => setViewingStudentId(s.id)}>
                    <div className="flex justify-between items-start mb-4">
                      <div className="min-w-0">
                        <h3 className="font-black text-white text-xl group-hover:text-sky-400 transition-colors">{s.name}</h3>
                        <p className="text-[10px] text-slate-500 font-black uppercase tracking-widest mt-0.5">Cycle {s.cycleCount} • {s.currentCount}/{s.target} Classes</p>
                      </div>
                      <span className="text-[9px] font-black uppercase px-2 py-1 bg-slate-800 rounded-lg text-slate-400 border border-slate-700">{s.type}</span>
                    </div>
                    <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden border border-black/20">
                      <div className="h-full bg-sky-500 shadow-[0_0_10px_rgba(14,165,233,0.3)] transition-all duration-700 ease-out" style={{ width: `${Math.min(100, (s.currentCount/s.target)*100)}%` }} />
                    </div>
                  </div>
                ))
              }
            </div>
          </div>
        ) : tab === "logs" ? (
          <div className="space-y-4 animate-in fade-in duration-500">
            <h2 className="text-2xl font-black text-white px-1">Master Records</h2>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="list" className="h-4 w-4" /></span>
              <input value={logSearchTerm} onChange={e => setLogSearchTerm(e.target.value)} placeholder="Search by name, date or topic..." className="w-full pl-11 pr-4 py-4 rounded-2xl bg-slate-900 border border-slate-800 outline-none focus:border-sky-500 transition-colors text-white" />
            </div>
            <div className="space-y-3">
              {filteredLogs.length === 0 ? <p className="text-center py-20 text-slate-600 text-sm font-medium">No records matching search.</p> : 
                filteredLogs.map(l => (
                  <div key={l.id} className="p-5 rounded-[1.5rem] bg-slate-900/40 border border-slate-800 flex justify-between items-center hover:border-slate-700 transition-colors">
                    <div className="min-w-0">
                      <p className="font-black text-white text-sm truncate">{l.studentName}</p>
                      <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">{l.date} • {l.day}</p>
                      <p className="text-xs text-sky-500 mt-1 font-bold">Cycle {l.cycleNum} • Lec #{l.lectureNum}</p>
                      {l.notes && <p className="text-xs text-slate-400 mt-2 line-clamp-1">{l.notes}</p>}
                    </div>
                    {l.notes && <Icon name="file-text" className="h-4 w-4 text-slate-700" />}
                  </div>
                ))
              }
            </div>
          </div>
        ) : (
          <FeesView 
            students={db.students} 
            payments={db.payments} 
            onMarkPaidSingle={(id, cycle, month) => {
              updateDB(draft => {
                const s = draft.students.find(x => x.id === id);
                if (s) draft.payments.unshift({ id: uid("pay"), kind: "single_cycle", studentId: id, studentName: s.name, cycle, paidAt: new Date().toISOString(), dateISO: formatISODate(new Date()), paidMonth: month });
              });
              pushToast("success", "Payment recorded");
            }}
            onMarkBatchMemberPaid={(sid, mname, month) => {
              updateDB(draft => {
                const s = draft.students.find(x => x.id === sid);
                if (s) draft.payments.unshift({ id: uid("pay"), kind: "batch_daily", studentId: sid, studentName: s.name, memberName: mname, paidAt: new Date().toISOString(), dateISO: formatISODate(new Date()), paidMonth: month });
              });
              pushToast("success", "Payment recorded");
            }}
          />
        )}
      </div>

      <div className="fixed bottom-0 left-0 right-0 z-50 border-t border-slate-900 bg-slate-950/90 backdrop-blur-md flex justify-around py-3">
        {[{ key: "home", l: "Home", i: "home" }, { key: "logs", l: "Logs", i: "list" }, { key: "fees", l: "Fees", i: "cash" }].map((it) => (
          <button key={it.key} onClick={() => {
            if (it.key === 'fees' && !isPremium) {
              setPremiumModalOpen(true);
              return;
            }
            setTab(it.key); setViewingStudentId(null);
          }}
            className={"flex flex-col items-center gap-1 transition-colors px-8 py-1 " + (tab === it.key && !viewingStudentId ? "text-sky-400" : "text-slate-500")}>
            <Icon name={it.i} />
            <span className="text-[10px] font-black uppercase tracking-[0.15em]">{it.l}{it.key === 'fees' && !isPremium ? ' 💎' : ''}</span>
          </button>
        ))}
      </div>

      <AddStudentModal open={addStudentOpen} onClose={() => setAddStudentOpen(false)} onAdd={(p: any) => {
        updateDB(draft => {
          const publicId = p.publicId || uid("pub");
          draft.students.unshift({
            id: uid("stu"),
            publicId,
            ...p,
            currentCount: 0,
            cycleCount: 1,
            history: [],
            notification: normalizeStudentNotification(null, formatISODate(new Date())),
            createdAt: new Date().toISOString(),
          });
        });
      }} />

      <LogLectureModal open={!!logLectureFor} onClose={() => setLogLectureFor(null)} student={db.students.find(s => s.id === logLectureFor) || null} 
        onAdd={(iso: string, notes: string) => {
          updateDB(draft => {
            const s = draft.students.find(x => x.id === logLectureFor);
            if (s) { s.history.push({ id: uid("lec"), cycleNum: s.cycleCount, lectureNum: s.currentCount + 1, date: iso, day: dayNameFromISO(iso), notes }); s.currentCount++; }
          });
          setLogLectureFor(null);
        }} 
      />

      <EditLectureModal 
        open={!!editLectureFor} 
        onClose={() => setEditLectureFor(null)} 
        lecture={editLectureFor?.lecture}
        onSave={(iso: string, notes: string) => {
          if (!editLectureFor) return;
          updateDB(draft => {
            const s = draft.students.find(x => x.id === editLectureFor.studentId);
            if (s) {
              const lec = s.history.find(h => h.id === editLectureFor.lecture.id);
              if (lec) {
                lec.date = iso;
                lec.day = dayNameFromISO(iso);
                lec.notes = notes;
              }
            }
          });
          setEditLectureFor(null);
        }}
      />

      <ExportChoiceModal open={!!exportChoiceFor} onClose={() => setExportChoiceFor(null)} student={exportChoiceFor} onExport={handleExportPDF} />

      {notificationFor && (
        <NotificationModal 
          open={!!notificationFor} 
          onClose={() => setNotificationFor(null)} 
          student={notificationFor}
          onUpdate={async (cfg) => {
            let userToken = db?.meta?.fcmToken;
            if (cfg.enabled && (!userToken || Notification.permission !== 'granted')) {
               try {
                 const t = await requestNotificationPermission();
                 userToken = t;
               } catch (err: any) {
                 pushToast("error", "Notification Error", err?.message || "Could not enable push notifications.");
                 return;
               }
            }
            updateDB(draft => {
              if (userToken) draft.meta.fcmToken = userToken;
              const s = draft.students.find(x => x.id === notificationFor.id);
              if (s) s.notification = cfg;
            });
            pushToast("success", "Reminders updated");
            setNotificationFor(null);
          }}
        />
      )}

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} name={db.meta.teacherName} whatsapp={db.meta.whatsappNumber}
        onLogout={handleLogout} 
        onSaveProfile={(n: string, w: string) => {
          updateDB(d => { d.meta.teacherName = n; d.meta.whatsappNumber = w; });
          pushToast("success", "Profile Saved", "Your name and WhatsApp number have been updated.");
        }}
        onUpdatePhoto={(p: string) => updateDB(d => { d.meta.profilePhoto = p; })}
        meta={db.meta}
        onAdvice={(rating: number, advice: string) => pushToast("success", "Thank you!", "Feedback sent to support team.")}
        userProfile={userProfile}
        isPremium={isPremium}
        onOpenPremium={() => setPremiumModalOpen(true)}
        referralCode={userProfile?.referralCode ?? ''}
        onToast={pushToast}
      />
    </div>
  );
};

function StudentDetailPage({ student, onBack, onLogLecture, onEditLecture, onExportPDF, onUndoLecture, onDelete, onStartNextCycle, onNotification, isPremium, onOpenPremium }: any) {
  const history = [...student.history].filter(h => h.cycleNum === student.cycleCount).reverse();
  const isCycleCompleted = student.currentCount >= student.target;

  return (
    <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
      <button onClick={onBack} className="text-sky-400 flex items-center gap-2 text-[11px] font-black hover:text-sky-300 hover:bg-sky-400/10 px-3 py-2 rounded-xl transition-all uppercase tracking-[0.2em] mb-2 w-max border border-sky-500/20 shadow-sm"><Icon name="chevron-left" className="h-4 w-4" /> Back to Dashboard</button>
      <div className="p-8 rounded-[3rem] bg-slate-900 border border-slate-800 text-center shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1 bg-sky-600" />
        <h2 className="text-3xl font-black text-white">{student.name}</h2>
        <p className="text-sky-500 font-black text-[10px] mt-2 uppercase tracking-[0.3em]">Cycle {student.cycleCount} • {student.type}</p>
        <div className="mt-8 text-7xl font-black text-white tracking-tighter">{student.currentCount}/{student.target}</div>
        
        <div className="mt-8 flex flex-col sm:flex-row gap-3">
          {isCycleCompleted ? (
            <button onClick={onStartNextCycle} className="flex-1 py-5 bg-emerald-600 hover:bg-emerald-500 transition-colors rounded-2xl font-black uppercase text-xs text-white shadow-lg">Start Next Cycle</button>
          ) : (
            <button onClick={onLogLecture} className="flex-1 py-5 bg-sky-600 hover:bg-sky-500 transition-colors rounded-2xl font-black uppercase text-xs text-white shadow-lg">Log New Class</button>
          )}
        </div>
        
        <div className="flex gap-3 mt-4">
          <button onClick={onExportPDF} className={"p-4 flex-1 flex flex-col items-center justify-center gap-2 border rounded-2xl transition-colors " + (isPremium ? "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-400" : "bg-violet-900/10 border-violet-500/20 text-violet-400")}>
            <Icon name="file-text" className="h-5 w-5" />
            <span className="text-[10px] font-black uppercase tracking-widest">{isPremium ? 'Create PDF' : '💎 PDF (Premium)'}</span>
          </button>
          <button onClick={onNotification} className={"p-4 flex-1 flex flex-col items-center justify-center gap-2 border rounded-2xl transition-colors " + (student.notification?.enabled ? "bg-sky-600/10 border-sky-500/30 text-sky-400" : "bg-slate-800 border-slate-700 text-slate-400")}>
            <Icon name="bell" className="h-5 w-5" />
            <span className={"text-[10px] font-black uppercase tracking-widest leading-tight " + (student.notification?.enabled ? "text-sky-400" : "text-slate-300")}>Set Reminders</span>
          </button>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between px-2 mb-4">
          <h4 className="text-[9px] font-black text-slate-600 uppercase tracking-[0.3em]">Active Cycle History</h4>
          {isCycleCompleted && <span className="text-[9px] font-black text-emerald-500 uppercase tracking-widest bg-emerald-500/10 px-2 py-1 rounded-lg border border-emerald-500/20">Cycle Goal Reached</span>}
        </div>
        
        {history.length === 0 ? (
          <div className="p-10 text-center border-2 border-dashed border-slate-900 rounded-3xl text-slate-600 text-[10px] font-bold uppercase tracking-widest">No classes logged for cycle {student.cycleCount}</div>
        ) : history.map(h => (
          <div key={h.id} className="p-4 sm:p-5 rounded-3xl bg-slate-900/60 border border-slate-800 flex flex-col gap-3 group transition-colors hover:border-slate-700 relative">
            <div className="flex justify-between items-start gap-4">
              <div className="min-w-0 pr-16 sm:pr-24">
                <p className="text-[10px] text-slate-500 font-black uppercase tracking-wider mb-1">#{h.lectureNum} • {h.date} ({h.day})</p>
                <p className="text-sm font-bold text-slate-200 break-words">{h.notes || "No topics specified"}</p>
              </div>
              <div className="absolute top-4 right-4 sm:top-5 sm:right-5 flex gap-1">
                <button onClick={() => onEditLecture(student.id, h)} className="p-2 sm:p-2.5 rounded-xl bg-slate-950/50 text-slate-400 hover:bg-sky-500/10 hover:text-sky-400 transition-all border border-slate-800 hover:border-sky-500/30">
                  <Icon name="edit" className="h-4 w-4" />
                </button>
                <button onClick={() => onUndoLecture(student.id, h.id)} className="p-2 sm:p-2.5 rounded-xl bg-slate-950/50 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 transition-all border border-slate-800 hover:border-rose-500/30">
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        ))}

        <button onClick={onDelete} className="w-full py-4 bg-rose-900/10 text-rose-500 border border-rose-500/20 rounded-2xl font-black uppercase text-[9px] tracking-widest mt-8 hover:bg-rose-900/20 transition-colors">Delete Student Profile</button>
      </div>
    </div>
  );
}

function FeesView({ students, payments, onMarkPaidSingle, onMarkBatchMemberPaid }: any) {
  const curMonth = MONTHS[new Date().getMonth()];
  const [selMonths, setSelMonths] = useState<Record<string, string>>({});

  const unpaidList = useMemo(() => {
    const list: any[] = [];
    students.forEach(s => {
      for (let c = 1; c <= s.cycleCount; c++) {
        if (c < s.cycleCount || s.currentCount >= s.target) {
          if (!payments.some(p => p.studentId === s.id && p.cycle === c && p.kind === 'single_cycle')) list.push({ s, cycle: c });
        }
      }
    });
    return list;
  }, [students, payments]);

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <h2 className="text-2xl font-black text-white px-1">Tuition & Billing</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        <div className="space-y-6">
          <h3 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em] px-2 flex items-center gap-2">
            <div className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" /> Pending Collections
          </h3>
          {unpaidList.length === 0 && students.filter(s => s.type === 'batch').length === 0 && <p className="p-8 text-center bg-slate-900/30 rounded-3xl text-slate-500 text-xs font-bold uppercase tracking-widest">All fees collected!</p>}
          {unpaidList.map(({s, cycle}) => (
            <div key={`${s.id}-${cycle}`} className="p-6 rounded-[2rem] bg-rose-500/[0.03] border border-rose-500/10 flex flex-col gap-4">
              <div className="flex justify-between items-center">
                <div className="min-w-0">
                  <p className="font-black text-white text-lg truncate">{s.name}</p>
                  <p className="text-[10px] font-black text-rose-500 uppercase tracking-widest mt-0.5">Cycle {cycle} Pending</p>
                </div>
                <button onClick={() => onMarkPaidSingle(s.id, cycle, selMonths[`${s.id}-${cycle}`] || curMonth)} 
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-[10px] font-black uppercase tracking-widest rounded-xl text-white shadow-lg">Mark Paid</button>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Select Month:</span>
                <select value={selMonths[`${s.id}-${cycle}`] || curMonth} onChange={e => setSelMonths({...selMonths, [`${s.id}-${cycle}`]: e.target.value})} 
                  className="flex-1 bg-slate-900 border border-slate-800 text-[10px] font-bold p-2.5 rounded-xl text-white outline-none">
                  {MONTHS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            </div>
          ))}
          {students.filter(s => s.type === 'batch').map(b => (
            <div key={b.id} className="p-6 rounded-[2rem] bg-slate-900/40 border border-slate-800 space-y-4">
              <p className="font-black text-white text-base pb-3 border-b border-slate-800 flex items-center gap-2 uppercase tracking-widest">
                {b.name} <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-500">BATCH</span>
              </p>
              {b.members?.map(m => {
                const isPaid = payments.some(p => p.studentId === b.id && p.memberName === m && p.dateISO === formatISODate(new Date()));
                return (
                  <div key={m} className="flex justify-between items-center py-2 border-b border-slate-800/50 last:border-0">
                    <span className={isPaid ? "text-slate-600 line-through text-sm font-bold" : "text-white text-sm font-bold"}>{m}</span>
                    {!isPaid && <button onClick={() => onMarkBatchMemberPaid(b.id, m, curMonth)} className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-[9px] font-black uppercase tracking-widest rounded-xl text-white">Pay {curMonth.slice(0,3)}</button>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="space-y-6">
          <h3 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em] px-2">Collection History</h3>
          <div className="space-y-3">
            {payments.slice(0, 15).map(p => (
              <div key={p.id} className="p-4 rounded-2xl bg-slate-900/40 border border-slate-800 flex justify-between items-center">
                <div>
                  <p className="text-sm font-black text-white">{p.studentName}{p.memberName ? ` (${p.memberName})` : ""}</p>
                  <p className="text-[10px] font-bold text-slate-500">{p.paidMonth} • {p.dateISO}</p>
                </div>
                <div className="text-[9px] font-black text-emerald-400 bg-emerald-500/10 px-3 py-1.5 rounded-xl border border-emerald-500/20 uppercase">Paid</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SettingsModal({ open, onClose, name, whatsapp, onLogout, onSaveProfile, onUpdatePhoto, meta, onAdvice, userProfile, isPremium, onOpenPremium, referralCode, onToast }: any) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [editingName, setEditingName] = useState(name || "");
  const [editingWhatsapp, setEditingWhatsapp] = useState(whatsapp || "");
  const [rating, setRating] = useState(0);
  const [advice, setAdvice] = useState("");
  const [showAbout, setShowAbout] = useState(false);
  useEffect(() => { setEditingName(name || ""); setEditingWhatsapp(whatsapp || ""); }, [name, whatsapp, open]);
  
  const handlePhoto = (e: any) => {
    const f = e.target.files?.[0];
    if (f) {
      const reader = new FileReader();
      reader.onloadend = () => onUpdatePhoto(reader.result as string);
      reader.readAsDataURL(f);
    }
  };
  
  return (
    <Modal open={open} onClose={onClose} title="Professional Profile">
      <div className="space-y-8 py-4">
        <div className="text-center space-y-4">
          <div className="relative group mx-auto w-24 h-24 cursor-pointer" onClick={() => fileRef.current?.click()}>
            {meta?.profilePhoto ? (
              <img src={meta.profilePhoto} className="w-full h-full rounded-[2rem] object-cover ring-4 ring-sky-500/20 shadow-2xl" alt="P" />
            ) : (
              <div className="w-full h-full bg-sky-600 rounded-[2rem] flex items-center justify-center text-3xl font-black text-white shadow-2xl">{name?.charAt(0) || "T"}</div>
            )}
            <div className="absolute inset-0 bg-black/40 rounded-[2rem] opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-[10px] font-black text-white uppercase">Upload</div>
            <input ref={fileRef} type="file" hidden accept="image/*" onChange={handlePhoto} />
          </div>
          <div className="space-y-2">
            <input value={editingName} onChange={e => setEditingName(e.target.value)} placeholder="Display Name" className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white font-bold outline-none text-center text-xl focus:border-sky-500" />
            <input value={editingWhatsapp} onChange={e => setEditingWhatsapp(e.target.value)} placeholder="WhatsApp Number" className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white font-bold outline-none text-center text-xl focus:border-sky-500" />
            <button onClick={() => onSaveProfile(editingName, editingWhatsapp)} className="w-full py-3 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-black text-[10px] uppercase tracking-widest shadow-lg transition-colors active:scale-[0.98]">Save Profile Settings</button>
          </div>
        </div>

        {/* ── Premium Status Section ── */}
        {userProfile && (
          <div className="p-5 rounded-2xl bg-slate-900/50 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Premium Status</h4>
              {isPremium ? (
                <span className="text-[9px] font-black text-violet-400 bg-violet-500/10 px-2 py-1 rounded-lg border border-violet-500/20">💎 ACTIVE</span>
              ) : (
                <button onClick={onOpenPremium} className="text-[9px] font-black text-amber-400 bg-amber-500/10 px-2 py-1 rounded-lg border border-amber-500/20 hover:bg-amber-500/20 transition-colors">Unlock Premium</button>
              )}
            </div>

            {isPremium && userProfile.premiumExpiry && (
              <p className="text-xs text-slate-300 font-bold">
                Premium সক্রিয় — মেয়াদ: {new Date(userProfile.premiumExpiry).toLocaleDateString('en-GB')} পর্যন্ত
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                <div className="text-lg font-black text-amber-400">🪙 {userProfile.coins}</div>
                <div className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">Coins</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                <div className="text-lg font-black text-sky-400">
                  {(() => {
                    const now = new Date();
                    const prefix = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
                    const count = userProfile.monthlyLoginDays.filter((d: string) => d.startsWith(prefix)).length;
                    return `${count}/15`;
                  })()}
                </div>
                <div className="text-[9px] text-slate-500 uppercase tracking-widest mt-1">এই মাসে Login</div>
              </div>
            </div>

            {/* Referral Code */}
            <div>
              <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-2">Your Referral Code</p>
              <div className="flex items-center gap-2">
                <div className="flex-1 p-3 rounded-xl bg-slate-950 border border-slate-800 text-center">
                  <span className="text-lg font-black text-violet-400 tracking-[0.3em]">{referralCode || '------'}</span>
                </div>
                <button
                  onClick={() => {
                    const msg = `Tutor Track দিয়ে আমি আমার সব tuition সহজে manage করি! তুমিও try করো 👉 https://tutor-track-ultra.web.app — Sign up করার সময় আমার referral code দাও: ${referralCode} — দুজনেই ৩ মাসের Premium পাবে! 🎉`;
                    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
                  }}
                  className="p-3 rounded-xl bg-green-600 hover:bg-green-500 text-white transition-colors text-sm"
                >
                  📲
                </button>
              </div>
              <p className="text-[9px] text-slate-600 mt-1 text-center">Share করলে দুজনেই ৩ মাস Premium পাবে</p>
            </div>
          </div>
        )}

        {/* Rating & Advice Section */}
        <div className="p-5 rounded-2xl bg-slate-900/50 border border-slate-800 shadow-inner">
          <h4 className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-4">Rate Your Experience</h4>
          <div className="flex justify-center gap-2 mb-4">
            {[1, 2, 3, 4, 5].map((s) => (
              <button key={s} onClick={() => setRating(s)} className={"text-2xl transition-all duration-200 " + (s <= rating ? "text-amber-400 scale-125" : "text-slate-700")}>★</button>
            ))}
          </div>
          <textarea 
            value={advice} 
            onChange={e => setAdvice(e.target.value)}
            placeholder="Any advice or feedback for us? Your message helps us grow." 
            className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white resize-none h-24 outline-none focus:border-amber-500/50 transition-all"
          />
          <button onClick={() => { onAdvice(rating, advice); setRating(0); setAdvice(""); }} className="w-full mt-3 py-3 bg-amber-600/10 hover:bg-amber-600/20 border border-amber-600/20 rounded-xl text-[9px] font-black uppercase tracking-widest text-amber-400 transition-colors">Submit Feedback</button>
        </div>

        {/* About Tutor Track Section */}
        <div className="rounded-2xl bg-slate-900/50 border border-slate-800 overflow-hidden">
          <button 
            onClick={() => setShowAbout(!showAbout)} 
            className="w-full p-5 flex items-center justify-between hover:bg-slate-800/50 transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="h-8 w-8 rounded-xl bg-sky-600/20 flex items-center justify-center">
                <Icon name="file-text" className="h-4 w-4 text-sky-400" />
              </div>
              <span className="text-xs font-black text-slate-300 uppercase tracking-widest">About Tutor Track</span>
            </div>
            <Icon name={showAbout ? "chevron-left" : "chevron-right"} className="h-4 w-4 text-slate-500" />
          </button>
          {showAbout && (
            <div className="px-5 pb-5 space-y-4 animate-in fade-in duration-300">
              <div className="h-px bg-slate-800" />
              <h3 className="text-lg font-black text-sky-400 tracking-tight leading-snug">Tutor Track — Professional Tuition Management Software</h3>
              <p className="text-sm text-slate-300 leading-relaxed text-justify">
                Tutor Track is a modern tuition management software designed to help teachers efficiently track lectures, manage students, and organize tuition records digitally.
              </p>
              <p className="text-sm text-slate-300 leading-relaxed text-justify">
                This platform allows tutors to count lectures, maintain structured records, and stay professionally organized without manual paperwork.
              </p>
              <p className="text-sm text-slate-300 leading-relaxed text-justify">
                Built for teachers and private tutors worldwide who want a simple, reliable, and digital solution for tuition management.
              </p>
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-xs text-slate-500">Developed by</span>
                  <span className="text-xs font-bold text-sky-400">Good Developers</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-slate-500">CEO</span>
                  <span className="text-xs font-bold text-white">Jony Ghosh</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-slate-500">Version</span>
                  <span className="text-xs font-mono text-slate-400">2.5.0-ultra</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-slate-500">Support</span>
                  <span className="text-xs text-slate-200 select-all">joneghosh2021@gmail.com</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-slate-800">
          <button onClick={() => { if(confirm("Log out of session?")) onLogout(); }} className="w-full py-4 bg-rose-900/10 text-rose-500 border border-rose-500/20 rounded-2xl font-black uppercase text-xs tracking-widest hover:bg-rose-900/20 transition-colors">Sign Out</button>
        </div>
      </div>
    </Modal>
  );
}

function NotificationModal({ open, onClose, student, onUpdate }: { open: boolean, onClose: () => void, student: Student, onUpdate: (cfg: NotificationConfig) => void }) {
  const [cfg, setCfg] = useState<NotificationConfig>(student.notification);

  const toggleDay = (idx: number) => {
    const days = cfg.daysOfWeek.includes(idx) 
      ? cfg.daysOfWeek.filter(d => d !== idx)
      : [...cfg.daysOfWeek, idx].sort();
    setCfg({...cfg, daysOfWeek: days});
  };

  return (
    <Modal open={open} onClose={onClose} title={`Reminders: ${student.name}`}>
      <div className="space-y-6">
        <div className="flex items-center justify-between p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div>
            <p className="text-sm font-bold text-white">Enable Reminders</p>
            <p className="text-[10px] text-slate-500 uppercase font-bold tracking-widest">Toggle push notifications</p>
          </div>
          <button 
            onClick={() => setCfg({...cfg, enabled: !cfg.enabled})}
            className={"relative w-12 h-6 rounded-full transition-colors " + (cfg.enabled ? "bg-sky-600" : "bg-slate-700")}
          >
            <div className={"absolute top-1 h-4 w-4 bg-white rounded-full transition-all " + (cfg.enabled ? "left-7" : "left-1")} />
          </button>
        </div>

        <div className={cfg.enabled ? "space-y-6 opacity-100" : "space-y-6 opacity-40 pointer-events-none"}>
          <Field label="Reminder Time">
            <input type="time" value={cfg.time} onChange={e => setCfg({...cfg, time: e.target.value})} className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none font-bold" />
          </Field>
          
          <Field label="Frequency Mode">
            <div className="grid grid-cols-2 gap-2 mt-2">
              {[
                {k: 'daily', l: 'Daily'}, 
                {k: 'weekly', l: 'Weekly'}, 
                {k: 'everyNDays', l: 'Interval'}, 
                {k: 'custom', l: 'Custom Days'}
              ].map(f => (
                <button key={f.k} onClick={() => setCfg({...cfg, frequency: f.k as any})}
                  className={"py-3 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all " + (cfg.frequency === f.k ? "bg-sky-600 text-white shadow-lg scale-[1.02]" : "bg-slate-900 text-slate-500 border border-slate-800")}>
                  {f.l}
                </button>
              ))}
            </div>
          </Field>

          {cfg.frequency === 'everyNDays' && (
            <Field label="Interval (Days)">
              <input type="number" value={cfg.intervalDays} onChange={e => setCfg({...cfg, intervalDays: clampInt(e.target.value, 1, 30)})} className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none" />
            </Field>
          )}

          {cfg.frequency === 'custom' && (
            <Field label="Select Specific Days">
              <div className="flex flex-wrap gap-2 mt-2">
                {DAYS_OF_WEEK.map((d, i) => (
                  <button key={d} onClick={() => toggleDay(i)}
                    className={"flex-1 min-w-[50px] py-3 rounded-xl text-[10px] font-black uppercase tracking-tighter transition-all " + (cfg.daysOfWeek.includes(i) ? "bg-emerald-600 text-white shadow-lg border-emerald-500" : "bg-slate-900 text-slate-600 border border-slate-800")}>
                    {d}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[9px] text-slate-500 font-bold uppercase tracking-wider text-center">Selected: {cfg.daysOfWeek.map(d => DAYS_OF_WEEK[d]).join(", ") || "None"}</p>
            </Field>
          )}
        </div>

        <button onClick={() => onUpdate(cfg)} className="w-full py-5 bg-sky-600 hover:bg-sky-500 text-white rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl transition-all active:scale-[0.98]">Update Settings</button>
      </div>
    </Modal>
  );
}

function PublicStudentView({ publicId }: { publicId: string }) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr(null);

    loadPublicStudent(publicId)
      .then((d) => {
        if (!alive) return;
        setData(d);
      })
      .catch((e) => {
        if (!alive) return;
        setErr(e?.message || 'Failed to load.');
      })
      .finally(() => {
        if (!alive) return;
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [publicId]);

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Tutor Track • Student View</h1>
          <a className="text-sm text-slate-300 hover:text-slate-100" href="/">Teacher Login</a>
        </div>

        {loading && <div className="mt-6 text-slate-300">Loading…</div>}
        {!loading && err && <div className="mt-6 text-red-300">{err}</div>}
        {!loading && !err && !data && (
          <div className="mt-6 text-slate-300">Invalid or expired link.</div>
        )}
        {!loading && !err && data && (
          <div className="mt-6 space-y-3">
            <div className="text-lg font-semibold">{data.studentName}</div>
            <div className="text-slate-300">
              Cycle: <span className="text-slate-100 font-semibold">{data.cycleCount}</span>
            </div>
            <div className="text-slate-300">
              Completed lectures in this cycle:{' '}
              <span className="text-slate-100 font-semibold">{data.currentCount}</span> / {data.target}
            </div>
            <div className="text-slate-400 text-sm">Last updated: {data.updatedAt ? new Date(data.updatedAt).toLocaleString() : '—'}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function AddStudentModal({ open, onClose, onAdd }: any) {
  const [type, setType] = useState<'single' | 'batch'>("single");
  const [name, setName] = useState("");
  const [members, setMembers] = useState("");
  const [target, setTarget] = useState(12);
  const [studentEmail, setStudentEmail] = useState("");
  const [guardianEmail, setGuardianEmail] = useState("");
  const handleConfirm = () => {
    if(!name.trim()) return;
    onAdd({
      type,
      name: name.trim(),
      target,
      members: type === 'batch' ? members.split(",").map(m => m.trim()).filter(Boolean) : [],
      studentEmail: studentEmail.trim() || undefined,
      guardianEmail: guardianEmail.trim() || undefined,
    });
    onClose();
    setName("");
    setMembers("");
    setStudentEmail("");
    setGuardianEmail("");
  };
  return (
    <Modal open={open} onClose={onClose} title="New Enrollment">
      <div className="space-y-6">
        <div className="flex gap-2 p-1.5 bg-slate-900 border border-slate-800 rounded-2xl">
          {['single', 'batch'].map(t => (
            <button key={t} onClick={() => setType(t as any)} className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${type === t ? "bg-sky-600 text-white shadow-lg" : "text-slate-500"}`}>{t}</button>
          ))}
        </div>
        <Field label={type === 'batch' ? "Batch Identity" : "Student Full Name"}>
          <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Type name..." className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none focus:border-sky-500" />
        </Field>
        <Field label="Lectures per Cycle"><input type="number" value={target} onChange={e => setTarget(parseInt(e.target.value))} className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none focus:border-sky-500" /></Field>
        <Field label="Student Email (optional)">
          <input value={studentEmail} onChange={e => setStudentEmail(e.target.value)} placeholder="student@example.com" className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none focus:border-sky-500" />
        </Field>
        <Field label="Guardian Email (optional)">
          <input value={guardianEmail} onChange={e => setGuardianEmail(e.target.value)} placeholder="guardian@example.com" className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none focus:border-sky-500" />
        </Field>
        {type === 'batch' && <Field label="Batch Members (comma separated)"><textarea value={members} onChange={e => setMembers(e.target.value)} placeholder="Jony, Ghosh, Rony..." className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white h-24 outline-none focus:border-sky-500 resize-none" /></Field>}
        <button onClick={handleConfirm} className="w-full py-5 bg-sky-600 hover:bg-sky-500 text-white rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl">Complete Enrollment</button>
      </div>
    </Modal>
  );
}

function EditLectureModal({ open, onClose, lecture, onSave }: { open: boolean, onClose: () => void, lecture: any, onSave: (iso: string, notes: string) => void }) {
  const [date, setDate] = useState(() => {
    if (lecture?.date) return lecture.date;
    return formatISODate(new Date());
  });
  const [notes, setNotes] = useState(lecture?.notes || "");

  useEffect(() => {
    if (open && lecture) {
      setDate(lecture.date || formatISODate(new Date()));
      setNotes(lecture.notes || "");
    }
  }, [open, lecture]);

  if (!lecture) return null;

  return (
    <Modal open={open} onClose={onClose} title="Edit Lecture">
      <div className="space-y-6">
        <Field label="Class Date">
          <input type="date" value={date} onChange={e => setDate(e.target.value)} required className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none font-bold" />
        </Field>
        <Field label="Topics Covered (Optional)">
          <textarea placeholder="e.g. Vector Math..." value={notes} onChange={e => setNotes(e.target.value)} className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white h-28 outline-none focus:border-sky-500 resize-none" />
        </Field>
        <button onClick={() => onSave(date, notes)} className="w-full py-5 bg-sky-600 hover:bg-sky-500 text-white rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl transition-colors mt-2">
          Save Changes
        </button>
      </div>
    </Modal>
  );
}

function LogLectureModal({ open, onClose, student, onAdd }: any) {
  const [date, setDate] = useState(formatISODate(new Date()));
  const [notes, setNotes] = useState("");
  if (!student) return null;
  return (
    <Modal open={open} onClose={onClose} title={`Lecture Log: ${student.name}`}>
      <div className="space-y-6">
        <Field label="Class Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white outline-none font-bold" /></Field>
        <Field label="Lecture Topic (Optional)"><textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="What did you cover today?" className="w-full p-4 rounded-2xl bg-slate-900 border border-slate-800 text-white h-28 outline-none focus:border-sky-500 resize-none" /></Field>
        <button onClick={() => onAdd(date, notes)} className="w-full py-5 bg-sky-600 hover:bg-sky-500 text-white rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl">Save Class Record</button>
      </div>
    </Modal>
  );
}

function ExportChoiceModal({ open, onClose, student, onExport }: any) {
  if (!student) return null;
  const cycles = Array.from({ length: student.cycleCount }, (_, i) => i + 1).reverse();
  return (
    <Modal open={open} onClose={onClose} title="Export Attendance Report">
      <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-6 px-1">Select cycle to download</p>
      {cycles.map(c => (
        <button key={c} onClick={() => onExport(student, c)} className="w-full p-6 mb-3 rounded-3xl bg-slate-900 border border-slate-800 hover:border-sky-500 transition-all flex justify-between items-center group">
          <span className="font-black text-white uppercase text-xs tracking-wider">Cycle {c} Report</span> 
          <Icon name="file-text" className="text-slate-600 group-hover:text-sky-500" />
        </button>
      ))}
    </Modal>
  );
}

export default App;