import { applyTheme } from "./theme";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { uploadImage } from "./cloudinary";

// ============ constants ============
const CATEGORIES = ["Electronics", "Keys", "Bag / Backpack", "Clothing", "ID / Card", "Water Bottle", "Book / Notes", "Other"];
const STUDENT_ID_PATTERN = /^\d{2}-\d{4}-\d{3}$/;

const STUDENT_TABS = ["browse", "activity"];
const ADMIN_TABS = ["dashboard", "post", "claims", "items", "history"];
const STAFF_ROLES = ["admin", "SSG_Officer", "OSDS_staff"];
const STAFF_ROLE_LABELS = { admin: "Administrator", SSG_Officer: "SSG Officer", OSDS_staff: "OSDS Staff" };
const isStaffRole = (role) => STAFF_ROLES.includes(role);
const tabsForRole = (role) =>
  role === "admin" ? [...ADMIN_TABS, "accounts"] : isStaffRole(role) ? ADMIN_TABS : STUDENT_TABS;
const homeTabForRole = (role) => (isStaffRole(role) ? "dashboard" : "browse");
const tabStorageKey = (role) => `lf:tab:${role}`;

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function formatStudentId(raw) {
  const digits = raw.replace(/\D/g, "").slice(0, 9);
  const p1 = digits.slice(0, 2);
  const p2 = digits.slice(2, 6);
  const p3 = digits.slice(6, 9);
  return [p1, p2, p3].filter(Boolean).join("-");
}

function readAndResizeImage(file, maxDim = 640, quality = 0.72) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("That file isn't an image."));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read that file."));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("Couldn't load that image."));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) { height = Math.round(height * (maxDim / width)); width = maxDim; }
          else { width = Math.round(width * (maxDim / height)); height = maxDim; }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function blurImageDataUrl(dataUrl, radius = 14) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("Couldn't blur that image."));
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if ("filter" in ctx) {
        // Overscan slightly so the blur's soft edges don't reveal a translucent border.
        const ox = img.width * 0.06;
        const oy = img.height * 0.06;
        ctx.filter = `blur(${radius}px)`;
        ctx.drawImage(img, -ox, -oy, img.width + ox * 2, img.height + oy * 2);
      } else {
        // Fallback for browsers without canvas filters: downscale then upscale.
        const small = document.createElement("canvas");
        small.width = Math.max(1, Math.round(img.width / 18));
        small.height = Math.max(1, Math.round(img.height / 18));
        small.getContext("2d").drawImage(img, 0, 0, small.width, small.height);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
      }
      resolve(canvas.toDataURL("image/jpeg", 0.72));
    };
    img.src = dataUrl;
  });
}

const timeAgo = (iso) => {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

// ============ API DATA LAYER ============
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

// --- students ---
const sbFetchStudents = () => api("/api/students");
const sbRegisterStudent = ({ name, studentId, contact }) =>
  api("/api/students", { method: "POST", body: JSON.stringify({ name, studentId, contact }) });
const sbLoginStudent = (studentId) =>
  api("/api/students", { method: "POST", body: JSON.stringify({ action: "login", studentId }) });

// --- admins ---
const sbLoginAdmin = ({ staffId, password }) =>
  api("/api/admins", { method: "POST", body: JSON.stringify({ staffId, password }) });
const sbFetchAdmins = (requesterId) =>
  api(`/api/admins?requesterId=${encodeURIComponent(requesterId)}`);
const sbCreateAdmin = (account) =>
  api("/api/admins", { method: "POST", body: JSON.stringify({ action: "create", ...account }) });
const sbUpdateAdmin = (account) =>
  api("/api/admins", { method: "POST", body: JSON.stringify({ action: "update", ...account }) });
const sbSetAdminPassword = ({ id, password, requesterId }) =>
  api("/api/admins", { method: "POST", body: JSON.stringify({ action: "password", id, password, requesterId }) });
const sbToggleAdmin = ({ id, requesterId }) =>
  api("/api/admins", { method: "POST", body: JSON.stringify({ action: "toggle", id, requesterId }) });
const sbDeleteAdmin = ({ id, requesterId }) =>
  api("/api/admins", { method: "POST", body: JSON.stringify({ action: "delete", id, requesterId }) });

// --- items ---
const sbFetchItems = () => api("/api/items");
const sbCreateItem = async (entry) => {
  let imageUrl = null;
  if (entry.image && entry.image.startsWith("data:")) {
    imageUrl = await uploadImage(entry.image);
  } else if (entry.image) {
    imageUrl = entry.image;
  }
  return api("/api/items", {
    method: "POST",
    body: JSON.stringify({ ...entry, image: imageUrl }),
  });
};
const sbDeleteItem = (id) => api(`/api/items?id=${id}`, { method: "DELETE" });

// --- claims ---
const sbFetchClaims = () => api("/api/claims");
const sbCreateClaim = (claim) => api("/api/claims", { method: "POST", body: JSON.stringify(claim) });
const sbDecideClaim = (claim, decision) =>
  api("/api/claims", { method: "PUT", body: JSON.stringify({ id: claim.id, decision }) });

// --- notifications ---
const sbFetchNotifs = () => api("/api/notifications");
const sbMarkNotifRead = (id) =>
  api("/api/notifications", { method: "PUT", body: JSON.stringify({ id }) });
const sbMarkAllRead = (audience) =>
  api("/api/notifications", { method: "PUT", body: JSON.stringify({ audience }) });

// ============ root component ============
export default function CampusLostFoundSystem() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [items, setItems] = useState([]);
  const [claims, setClaims] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [toast, setToast] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [tab, setTab] = useState("browse");

  const loadAll = useCallback(async () => {
    try {
      const [i, c, n] = await Promise.all([sbFetchItems(), sbFetchClaims(), sbFetchNotifs()]);
      setItems(i);
      setClaims(c);
      setNotifications(n);
    } catch (e) {
      console.error("Load error:", e.message);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const session = localStorage.getItem("lf:session");
      if (session) {
        try {
          const profile = JSON.parse(session);
          setUser(profile);
          const saved = localStorage.getItem(tabStorageKey(profile.role));
          setTab(saved && tabsForRole(profile.role).includes(saved) ? saved : homeTabForRole(profile.role));
        } catch {}
      }
      await loadAll();
      setBooting(false);
    })();
  }, [loadAll]);

  useEffect(() => {
    if (booting) return;
    const t = setInterval(loadAll, 10000);
    return () => clearInterval(t);
  }, [booting, loadAll]);

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3200);
  };

  const login = (u) => {
    setUser(u);
    localStorage.setItem("lf:session", JSON.stringify(u));
    const home = homeTabForRole(u.role);
    setTab(home);
    localStorage.setItem(tabStorageKey(u.role), home);
  };
  const logout = () => {
    setUser(null);
    localStorage.removeItem("lf:session");
  };

  const changeTab = (key) => {
    setTab(key);
    if (user) localStorage.setItem(tabStorageKey(user.role), key);
  };

  const registerStudent = async ({ name, studentId, contact }) => {
    try {
      const { profile } = await sbRegisterStudent({ name, studentId, contact });
      login(profile);
      await loadAll();
      return null;
    } catch (e) { return e.message; }
  };
  const loginStudent = async (studentId) => {
    try {
      const { profile } = await sbLoginStudent(studentId);
      login(profile);
      return null;
    } catch (e) { return e.message; }
  };
  const loginAdmin = async ({ staffId, password }) => {
    try {
      const { profile } = await sbLoginAdmin({ staffId, password });
      login(profile);
      return null;
    } catch (e) { return e.message; }
  };

  const addItem = async (entry) => {
    try {
      const item = await sbCreateItem(entry);
      setItems((prev) => [item, ...prev]);
      flash(entry.type === "lost" ? "Lost item posted to the board." : "Found item posted to the board.");
      return item;
    } catch (e) {
      flash("Couldn't post item: " + e.message);
    }
  };
  const removeItem = async (id) => {
    await sbDeleteItem(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
    setClaims((prev) => prev.filter((c) => c.itemId !== id));
  };

  const markNotifRead = async (id) => {
    await sbMarkNotifRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };
  const markAllRead = async (audienceKey) => {
    await sbMarkAllRead(audienceKey);
    setNotifications((prev) => prev.map((n) => (n.audience === audienceKey ? { ...n, read: true } : n)));
  };

  const submitClaim = async (item, proof) => {
    try {
      const proofPhotoUrl = proof.photo ? await uploadImage(proof.photo) : null;
      const claim = await sbCreateClaim({
        itemId: item.id,
        itemTitle: item.title,
        claimant: { id: user.id, name: user.name, studentId: user.studentId, contact: user.contact },
        message: proof.message,
        proofPhotoUrl,
      });
      setClaims((prev) => [claim, ...prev]);
      flash("Claim sent to admin for verification. You'll be notified once it's reviewed.");
      return true;
    } catch (e) {
      flash("Couldn't send claim: " + e.message);
      return false;
    }
  };
  const decideClaim = async (claim, decision) => {
    try {
      await sbDecideClaim(claim, decision);
      await loadAll();
      flash(decision === "approved" ? "Claim approved. Item marked resolved." : "Claim rejected.");
    } catch (e) {
      flash("Failed: " + e.message);
    }
  };

  const myNotifs = useMemo(() => {
    if (!user) return [];
    const key = isStaffRole(user.role) ? "admin" : user.id;
    return notifications
      .filter((n) => n.audience === key)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }, [notifications, user]);

  const unreadCount = myNotifs.filter((n) => !n.read).length;

  if (booting) {
    return (
      <div style={{ ...styles.page, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 300 }}>
        <GlobalStyle />
        <span style={styles.loadingText}>Loading the board…</span>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onRegister={registerStudent} onLoginStudent={loginStudent} onLoginAdmin={loginAdmin} />;
  }

  // Never leave the board blank if the stored tab doesn't belong to this role.
  const activeTab = tabsForRole(user.role).includes(tab) ? tab : homeTabForRole(user.role);

  return (
    <div className="app-page" style={styles.page}>
      <GlobalStyle />
      <Header user={user} unreadCount={unreadCount} onToggleNotif={() => setNotifOpen((v) => !v)} onLogout={logout} />

      {notifOpen && (
        <NotificationPanel
          notifs={myNotifs}
          onClose={() => setNotifOpen(false)}
          onMarkRead={markNotifRead}
          onMarkAll={() => markAllRead(isStaffRole(user.role) ? "admin" : user.id)}
        />
      )}

      <NavTabs role={user.role} tab={activeTab} setTab={changeTab} pendingCount={claims.filter((c) => c.status === "pending").length} />

      {toast && <div className="app-toast" style={styles.toast}>{toast}</div>}

      <main className="app-main" style={styles.main}>
        {user.role === "student" && activeTab === "browse" && (
          <BrowseBoard items={items} user={user} onClaim={submitClaim} claims={claims} />
        )}
        {user.role === "student" && activeTab === "activity" && <MyActivity user={user} claims={claims} />}

        {isStaffRole(user.role) && activeTab === "dashboard" && <AdminDashboard items={items} claims={claims} />}
        {isStaffRole(user.role) && activeTab === "post" && (
          <ReportForm user={user} onSubmit={addItem} onDone={() => changeTab("items")} />
        )}
        {isStaffRole(user.role) && activeTab === "claims" && <ClaimsQueue claims={claims} items={items} onDecide={decideClaim} />}
        {isStaffRole(user.role) && activeTab === "items" && <AdminItems items={items} claims={claims} onRemove={removeItem} />}
        {isStaffRole(user.role) && activeTab === "history" && <HistoryLog items={items} claims={claims} />}
        {user.role === "admin" && activeTab === "accounts" && (
          <AccountsPanel user={user} onFlash={flash} />
        )}
      </main>

     
    </div>
  );
}

// ============ auth screen ============
function AuthScreen({ onRegister, onLoginStudent, onLoginAdmin }) {
  const [mode, setMode] = useState("student");
  const [studentMode, setStudentMode] = useState("login");
  const [name, setName] = useState("");
  const [studentId, setStudentId] = useState("");
  const [contact, setContact] = useState("");
  const [loginId, setLoginId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submitRegister = async () => {
    setError("");
    if (!name.trim() || !contact.trim()) return setError("Enter your name and a way to contact you.");
    if (!STUDENT_ID_PATTERN.test(studentId.trim())) return setError("Student ID should look like xx-xxxx-xxx.");
    setBusy(true);
    const err = await onRegister({ name: name.trim(), studentId: studentId.trim(), contact: contact.trim() });
    setBusy(false);
    if (err) setError(err);
  };
  const submitLogin = async () => {
    setError("");
    if (!STUDENT_ID_PATTERN.test(loginId.trim())) return setError("Student ID should look like xx-xxxx-xxx.");
    setBusy(true);
    const err = await onLoginStudent(loginId.trim());
    setBusy(false);
    if (err) setError(err);
  };
  const submitAdmin = async () => {
    setError("");
    if (!staffId.trim() || !adminPassword.trim()) return setError("Enter your staff ID and password.");
    setBusy(true);
    const err = await onLoginAdmin({ staffId: staffId.trim(), password: adminPassword.trim() });
    setBusy(false);
    if (err) setError(err);
  };

  const heading =
    mode === "admin"
      ? { kicker: "Admin access", title: "Admin sign in", sub: "Sign in with the admin ID issued by the administrator. SSG officers and OSDS staff use the same console." }
      : studentMode === "register"
        ? { kicker: "Student access", title: "Create your account", sub: "Register once with your student ID — it becomes your login for the board." }
        : { kicker: "Student access", title: "Welcome back", sub: "Log in with the student ID you registered to pick up where you left off." };

  return (
    <div style={{ ...styles.page, display: "flex", alignItems: "center", justifyContent: "center", paddingBottom: 0 }}>
      <GlobalStyle />
      <div className="auth-shell">
        <aside className="auth-hero" style={styles.hero}>
          <span style={styles.heroBadge}>Campus Lost &amp; Found</span>
          <h1 className="auth-hero-title" style={styles.heroTitle}>Lost it on campus?<br />Recover it here.</h1>
          <p className="auth-hero-text" style={styles.heroText}>
            A single, verified record of items lost and found across campus. File a report in under a minute, monitor items turned in to the admin desk, and submit a claim for admin review before handover.
          </p>
          <ul className="auth-hero-list" style={styles.heroList}>
            {[
              ["01", "Visit the SSG/OSDS Office", "Report the lost item in person and provide a description, the location where it was last seen, and a photo if available."],
              ["02", "File your report", "Complete the lost-item report form at the office so the SSG/OSDS officer/staff can officially log your report."],
              ["03", "Review found items", "Items turned in to the SSG/OSDS office and are posted to the board as they are received."],
              ["04", "Submit a claim", "Confirm ownership with a detail only the owner would know. Admins verify each claim before releasing the item."],
            ].map(([num, title, text]) => (
              <li key={num} style={styles.heroItem}>
                <span style={styles.heroNum}>{num}</span>
                <div>
                  <div style={styles.heroItemTitle}>{title}</div>
                  <div className="auth-hero-item-text" style={styles.heroItemText}>{text}</div>
                </div>
              </li>
            ))}
          </ul>
          <div className="auth-hero-chips" style={styles.heroChips}>
            <span style={styles.heroChip}><span style={styles.chipDotLost} />Lost reports</span>
            <span style={styles.heroChip}><span style={styles.chipDotFound} />Found reports</span>
            <span style={styles.heroChip}><span style={styles.chipDotFree} />Admin verified</span>
          </div>
          <p className="auth-hero-proof" style={styles.heroProof}>Free for enrolled students · Reviewed by campus admin</p>
        </aside>

        <section className="auth-card" style={styles.authCard}>
          <div className="auth-brand-mobile">
            <span style={styles.brandDot} />Campus Lost &amp; Found
          </div>
          <div style={styles.kicker}>{heading.kicker}</div>
          <h2 style={styles.authTitle}>{heading.title}</h2>
          <p style={styles.authSub}>{heading.sub}</p>

          <div style={styles.segSwitch} role="tablist" aria-label="Account type">
            <button role="tab" aria-selected={mode === "student"} style={{ ...styles.segBtn, ...(mode === "student" ? styles.segBtnActive : {}) }} onClick={() => { setMode("student"); setError(""); }}>Student</button>
            <button role="tab" aria-selected={mode === "admin"} style={{ ...styles.segBtn, ...(mode === "admin" ? styles.segBtnActive : {}) }} onClick={() => { setMode("admin"); setError(""); }}>Admin</button>
          </div>

          {mode === "student" && (
            <>
              {studentMode === "register" ? (
                <>
                  <label style={styles.label}>Full name
                    <input style={styles.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Jamie Cruz" />
                  </label>
                  <label style={styles.label}>Student ID
                    <input style={styles.input} value={studentId} onChange={(e) => setStudentId(formatStudentId(e.target.value))} placeholder="xx-xxxx-xxx" inputMode="numeric" />
                  </label>
                  <label style={styles.label}>Contact info
                    <input style={styles.input} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email or phone" />
                  </label>
                  {error && <div style={styles.formError}>{error}</div>}
                  <button style={styles.submitBtnWide} disabled={busy} onClick={submitRegister}>{busy ? "Registering…" : "Register & continue"}</button>
                </>
              ) : (
                <>
                  <label style={styles.label}>Student ID
                    <input style={styles.input} value={loginId} onChange={(e) => setLoginId(formatStudentId(e.target.value))} placeholder="xx-xxxx-xxx" inputMode="numeric" />
                    <span style={styles.fieldHint}>Use the ID you registered with.</span>
                  </label>
                  {error && <div style={styles.formError}>{error}</div>}
                  <button style={styles.submitBtnWide} disabled={busy} onClick={submitLogin}>{busy ? "Logging in…" : "Log in"}</button>
                </>
              )}
            </>
          )}

          {mode === "admin" && (
            <>
              <label style={styles.label}>Admins ID
                <input
                  style={styles.input}
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  placeholder="e.g. Account ID"
                  autoFocus
                />
              </label>
              <label style={styles.label}>Password
                <input
                  style={styles.input}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Password"
                  type="password"
                  onKeyDown={(e) => { if (e.key === "Enter") submitAdmin(); }}
                />
              </label>
              {error && <div style={styles.formError}>{error}</div>}
              <button style={styles.submitBtnWide} disabled={busy} onClick={submitAdmin}>
                {busy ? "Entering…" : "Sign in to the console"}
              </button>
            </>
          )}

          {mode === "student" && (
            <p style={styles.switchLine}>
              {studentMode === "register" ? "Already registered?" : "New here?"}{" "}
              <button style={styles.switchLink} onClick={() => { setStudentMode(studentMode === "register" ? "login" : "register"); setError(""); }}>
                {studentMode === "register" ? "Log in instead" : "Create an account"}
              </button>
            </p>
          )}

          <p className="auth-note" style={styles.authNote}>
            {mode === "admin"
              ? "Staff accounts are created by an administrator. Passwords are salted and hashed with scrypt before storage."
              : "This is a lightweight identity for the board, not a secured login — don't use a real password here."}
          </p>
        </section>
      </div>
    </div>
  );
}

// ============ header + nav ============
function Header({ page, user, unreadCount, onToggleNotif, onLogout }) {
  return (
    <header className="app-header" style={styles.header}>
      <div className="app-header-inner" style={styles.headerInner}>
        <div>
          <div style={styles.kicker}>{isStaffRole(user.role) ? "Admin Console" : "Campus Board"}</div>
                    <h1 className="app-title" style={styles.title}>
            {{ browse: "Browse Board", activity: "My Claims", dashboard: "Dashboard", post: "Post Item", claims: "Claims", items: "All Items", history: "History Log", accounts: "Accounts" }[page]}
          </h1>
        </div>
        <div style={styles.headerRight}>
          <button style={styles.bellBtn} onClick={onToggleNotif} aria-label="Notifications">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
            {unreadCount > 0 && <span style={styles.bellBadge}>{unreadCount}</span>}
          </button>
          <div style={styles.userChip}>
            <span className="app-user-name" style={styles.userName}>{user.name}</span>
            <span style={styles.userRole}>{isStaffRole(user.role) ? STAFF_ROLE_LABELS[user.role] || "staff" : user.studentId}</span>
          </div>
          <button style={styles.logoutBtn} onClick={onLogout}>Log out</button>
        </div>
      </div>
    </header>
  );
}

function NavTabs({ role, tab, setTab, pendingCount }) {
  const studentTabs = [
    { key: "browse", label: "Browse Board" },
    { key: "activity", label: "My Claims" },
  ];
  const adminTabs = [
    { key: "dashboard", label: "Dashboard" },
    { key: "post", label: "Post Item" },
    { key: "claims", label: `Claims${pendingCount ? ` (${pendingCount})` : ""}` },
    { key: "items", label: "All Items" },
    { key: "history", label: "History Log" },
  ];
  if (role === "admin") adminTabs.push({ key: "accounts", label: "Accounts" });
  const tabs = isStaffRole(role) ? adminTabs : studentTabs;
  return (
    <div className="app-nav" style={styles.navWrap}>
      <div className="app-nav-inner" style={styles.navInner}>
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} style={{ ...styles.tabBtn, ...(tab === t.key ? styles.tabBtnActive : {}) }}>
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function NotificationPanel({ notifs, onClose, onMarkRead, onMarkAll }) {
  return (
    <div style={styles.notifOverlay} onClick={onClose}>
      <div className="notif-panel" style={styles.notifPanel} onClick={(e) => e.stopPropagation()}>
        <div style={styles.notifHeader}>
          <h3 style={styles.notifTitle}>Notifications</h3>
          <button style={styles.linkBtn} onClick={onMarkAll}>Mark all read</button>
        </div>
        {notifs.length === 0 ? (
          <div style={styles.emptyStateSmall}>Nothing here yet.</div>
        ) : (
          <div style={styles.notifList}>
            {notifs.map((n) => (
              <div key={n.id} style={{ ...styles.notifItem, opacity: n.read ? 0.6 : 1 }} onClick={() => onMarkRead(n.id)}>
                <div style={styles.notifItemTitle}>
                  {!n.read && <span style={styles.dot} />}
                  {n.title}
                </div>
                <div style={styles.notifItemBody}>{n.body}</div>
                <div style={styles.notifItemTime}>{timeAgo(n.createdAt)}</div>
              </div>
            ))}
          </div>
        )}
        <button style={styles.closePanelBtn} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

// ============ student: browse board ============
function BrowseBoard({ items, user, onClaim, claims }) {
  const [subTab, setSubTab] = useState("found");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [claimTarget, setClaimTarget] = useState(null);

  const myClaimedItemIds = claims.filter((c) => c.claimant.id === user.id).map((c) => c.itemId);

  const filtered = items.filter((it) => {
    if (it.type !== subTab) return false;
    if (it.status === "resolved") return false;
    if (category !== "All" && it.category !== category) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return it.title.toLowerCase().includes(q) || (it.description || "").toLowerCase().includes(q) || it.location.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div>
      <div style={styles.subTabs}>
        <button style={{ ...styles.subTabBtn, ...(subTab === "found" ? styles.subTabBtnActive : {}) }} onClick={() => setSubTab("found")}>Found items</button>
        <button style={{ ...styles.subTabBtn, ...(subTab === "lost" ? styles.subTabBtnActive : {}) }} onClick={() => setSubTab("lost")}>Lost items</button>
      </div>

      <div style={styles.filterRow}>
        <input style={styles.search} placeholder="Search by item, place, or detail…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select style={styles.select} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option>All</option>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div style={styles.emptyState}>{subTab === "found" ? "No found items match right now." : "No lost items match right now."}</div>
      ) : (
        <div className="app-grid" style={styles.grid}>
          {filtered.map((it) => {
            const isMine = it.postedBy.id === user.id;
            const alreadyClaimed = myClaimedItemIds.includes(it.id);
            const pendingClaimsForItem = claims.filter((c) => c.itemId === it.id && c.status === "pending").length;
            return (
              <ItemCard key={it.id} item={it} pendingClaims={pendingClaimsForItem}>
                {it.type === "found" && !isMine && (
                  <button style={{ ...styles.resolveBtn, opacity: alreadyClaimed ? 0.6 : 1 }} disabled={alreadyClaimed} onClick={() => setClaimTarget(it)}>
                    {alreadyClaimed ? "Claim sent" : "This is mine — claim it"}
                  </button>
                )}
                {isMine && <div style={styles.mineTag}>Posted by you</div>}
              </ItemCard>
            );
          })}
        </div>
      )}

      {claimTarget && (
        <ClaimModal
          item={claimTarget}
          onCancel={() => setClaimTarget(null)}
          onSubmit={(proof) => onClaim(claimTarget, proof)}
        />
      )}
    </div>
  );
}

function ClaimModal({ item, onCancel, onSubmit }) {
  const [message, setMessage] = useState("");
  const [photo, setPhoto] = useState(null);
  const [photoError, setPhotoError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef(null);

  const pickPhoto = async (file) => {
    if (!file) return;
    setPhotoError("");
    setPhotoBusy(true);
    try { setPhoto(await readAndResizeImage(file, 720, 0.72)); }
    catch (e) { setPhotoError(e.message); }
    setPhotoBusy(false);
  };

  const submit = async () => {
    if (!message.trim()) return setError("Add a written detail before sending — a photo alone isn't enough.");
    setError("");
    setSending(true);
    const ok = await onSubmit({ message: message.trim(), photo });
    setSending(false);
    if (ok) onCancel();
    else setError("Couldn't send the claim. Check your connection and try again.");
  };

  return (
    <div className="overlay-pad" style={styles.overlay} onClick={onCancel}>
      <div className="modal-card" style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeader}>
          <h2 style={styles.modalTitle}>Claim "{item.title}"</h2>
          <button style={styles.closeBtn} onClick={onCancel} aria-label="Close">×</button>
        </div>
        <p style={styles.modalHint}>Describe something that proves it's yours — a mark, a sticker, what's inside. A photo is optional extra proof. The admin reviews this before releasing the item.</p>
        <label style={styles.label}>Written detail <span style={styles.requiredMark}>*</span>
          <textarea
            style={{ ...styles.input, minHeight: 76, resize: "vertical" }}
            value={message}
            onChange={(e) => { setMessage(e.target.value); if (error) setError(""); }}
            placeholder="e.g. It has a dented corner and a green case with my initials."
          />
        </label>

        <div style={styles.groupLabel}>Photo proof <span style={styles.optionalTag}>(optional extra proof)</span></div>
        {photo ? (
          <div style={styles.thumbRow}>
            <img src={photo} alt="Photo proof preview" style={styles.thumb} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={styles.thumbTitle}>Photo attached</div>
              <div style={styles.thumbHint}>A receipt, the item in use, or a unique mark</div>
            </div>
            <button style={styles.removePhotoBtn} onClick={() => setPhoto(null)}>Remove</button>
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileRef.current && fileRef.current.click()}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current && fileRef.current.click(); } }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); pickPhoto(e.dataTransfer.files && e.dataTransfer.files[0]); }}
            style={styles.dropzone}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; pickPhoto(f); }}
            />
            {photoBusy ? (
              <span style={styles.dropText}>Processing photo…</span>
            ) : (
              <>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
  <path d="M3 7h4l2-3h6l2 3h4v13H3z" />
  <circle cx="12" cy="13" r="4" />
</svg>
                <span style={styles.dropText}>Upload a photo instead</span>
                <span style={styles.dropHint}>JPG or PNG — resized automatically</span>
              </>
            )}
          </div>
        )}
        {photoError && <div style={styles.fieldError}>{photoError}</div>}

        {error && <div style={styles.formError}>{error}</div>}
        <div style={styles.modalActions}>
          <button style={styles.cancelBtn} onClick={onCancel} disabled={sending}>Cancel</button>
          <button style={{ ...styles.submitBtn, opacity: sending ? 0.7 : 1 }} onClick={submit} disabled={sending}>
            {sending ? "Sending…" : "Send to admin"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============ admin: post item ============
function ReportForm({ user, onSubmit, onDone }) {
  const [type, setType] = useState("lost");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [image, setImage] = useState(null);
  const [imageError, setImageError] = useState("");
  const [processingImage, setProcessingImage] = useState(false);
  const [blurEnabled, setBlurEnabled] = useState(false);
  const [blurredImage, setBlurredImage] = useState(null);
  const [blurring, setBlurring] = useState(false);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);

  const clearFieldError = (field) =>
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));

  const handleFile = async (file) => {
    if (!file) return;
    setImageError("");
    setProcessingImage(true);
    try {
      const dataUrl = await readAndResizeImage(file);
      setImage(dataUrl);
      setBlurEnabled(false);
      setBlurredImage(null);
    } catch (err) {
      setImageError(err.message || "Couldn't process that image.");
    }
    setProcessingImage(false);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files && e.dataTransfer.files[0]);
  };

  const toggleBlur = async () => {
    if (!image || blurring) return;
    if (blurEnabled) {
      setBlurEnabled(false);
      return;
    }
    setBlurEnabled(true);
    if (blurredImage) return;
    setBlurring(true);
    try {
      setBlurredImage(await blurImageDataUrl(image));
    } catch (err) {
      setImageError(err.message || "Couldn't blur that image.");
      setBlurEnabled(false);
    }
    setBlurring(false);
  };

  const submit = async () => {
    const next = {};
    if (!title.trim()) next.title = "Give the item a short, recognisable name.";
    if (!title.trim() || !location.trim()) {
      if (!location.trim()) next.location = type === "lost" ? "Where was it last seen?" : "Where did you find it?";
      setErrors(next);
      return;
    }
    if (blurEnabled && !blurredImage) {
      setImageError("The photo is still being blurred — try again in a moment.");
      return;
    }
    setErrors({});
    setSaving(true);
    await onSubmit({
      type, title: title.trim(), description: description.trim(), location: location.trim(),
      category, contact: user.contact,
      image: blurEnabled && blurredImage ? blurredImage : image,
      postedBy: { id: user.id, name: user.name, studentId: user.studentId },
    });
    setSaving(false);
    onDone();
  };

  const previewItem = {
    id: "preview", type, title: title.trim() || "Untitled item",
    description: description.trim(), location: location.trim() || "Location not set",
    category, image: blurEnabled && blurredImage ? blurredImage : image,
    status: "open", postedAt: new Date().toISOString(),
    postedBy: { id: user.id, name: user.name, studentId: user.studentId },
  };

  const typeOptions = [
    { key: "lost", title: "Lost item", hint: "Something went missing" },
    { key: "found", title: "Found item", hint: "Something was turned in" },
  ];

  return (
    <div className="post-card" style={styles.postCard}>
      <div style={styles.postHeader}>
        <div style={styles.kicker}>New board entry</div>
        <h2 style={styles.postTitle}>Post a lost or found item</h2>
        <p style={styles.postSub}>
          Students see this on the board immediately. A clear photo and a few identifying details make an item far quicker to reunite.
        </p>
      </div>

      <div className="post-grid">
        <div className="post-form">
          <div style={styles.groupLabel}>What are you posting?</div>
          <div style={styles.typeCards} role="radiogroup" aria-label="Item type">
            {typeOptions.map((opt) => {
              const active = type === opt.key;
              const accent = opt.key === "lost" ? COLORS.rust : COLORS.mustard;
              return (
                <button
                  key={opt.key}
                  role="radio"
                  aria-checked={active}
                  onClick={() => setType(opt.key)}
                  style={{
                    ...styles.typeCard,
                    ...(active ? (opt.key === "lost" ? styles.typeCardActiveLost : styles.typeCardActiveFound) : {}),
                  }}
                >
                  <span style={{ ...styles.typeDot, borderColor: active ? accent : "rgba(255,255,255,0.4)", background: active ? accent : "transparent" }} />
                  <span>
                    <span style={styles.typeCardTitle}>{opt.title}</span>
                    <span style={styles.typeCardHint}>{opt.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <label style={styles.label}>
            Item name <span style={styles.requiredMark}>*</span>
            <input
              style={{ ...styles.input, ...(errors.title ? styles.inputInvalid : {}) }}
              value={title}
              aria-invalid={!!errors.title}
              onChange={(e) => { setTitle(e.target.value); clearFieldError("title"); }}
              placeholder="e.g. Blue Hydro Flask"
            />
            {errors.title && <span style={styles.fieldError}>{errors.title}</span>}
          </label>

          <label style={styles.label}>
            Description <span style={styles.optionalTag}>(optional)</span>
            <textarea
              style={{ ...styles.input, minHeight: 74, resize: "vertical" }}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Color, brand, stickers, condition, anything that would identify it…"
            />
            <span style={styles.counter}>{description.length} characters</span>
          </label>

          <div className="row-split" style={styles.formRow}>
            <label style={{ ...styles.label, flex: 1 }}>
              {type === "lost" ? "Last seen near" : "Found near"} <span style={styles.requiredMark}>*</span>
              <input
                style={{ ...styles.input, ...(errors.location ? styles.inputInvalid : {}) }}
                value={location}
                aria-invalid={!!errors.location}
                onChange={(e) => { setLocation(e.target.value); clearFieldError("location"); }}
                placeholder="e.g. Library, 2nd floor"
              />
              {errors.location && <span style={styles.fieldError}>{errors.location}</span>}
            </label>
            <label style={{ ...styles.label, flex: 1 }}>
              Category
              <select style={styles.input} value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
          </div>

          <div style={styles.groupLabel}>Photo <span style={styles.optionalTag}>(optional)</span></div>
          <div
            onClick={() => fileRef.current && fileRef.current.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current && fileRef.current.click(); } }}
            role="button"
            tabIndex={0}
            style={{ ...styles.dropzone, ...(dragging ? styles.dropzoneActive : {}) }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; handleFile(f); }}
            />
            {processingImage ? (
              <span style={styles.dropText}>Processing image…</span>
            ) : (
              <>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
  <path d="M3 7h4l2-3h6l2 3h4v13H3z" />
  <circle cx="12" cy="13" r="4" />
</svg>
                <span style={styles.dropText}>Drag a photo here, or click to browse</span>
                <span style={styles.dropHint}>JPG or PNG — resized automatically</span>
              </>
            )}
          </div>
          {imageError && <div style={styles.formError}>{imageError}</div>}
          {image && (
            <>
              <div style={styles.thumbRow}>
                <img
                  src={blurEnabled && blurredImage ? blurredImage : image}
                  alt="Selected item"
                  style={styles.thumb}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={styles.thumbTitle}>
                    Photo attached
                    {blurEnabled && <span style={styles.blurBadge}>Blurred</span>}
                  </div>
                  <div style={styles.thumbHint}>Click the box above to replace it.</div>
                </div>
                <button style={styles.removeImageBtn} onClick={() => { setImage(null); setBlurEnabled(false); setBlurredImage(null); }}>Remove</button>
              </div>
              <label style={{ ...styles.blurToggle, opacity: blurring ? 0.7 : 1 }}>
                <input
                  type="checkbox"
                  checked={blurEnabled}
                  disabled={blurring}
                  onChange={toggleBlur}
                  style={styles.blurCheckbox}
                />
                <span>
                  <span style={styles.blurTitle}>Blur this photo</span>
                  <span style={styles.blurHint}>
                    {blurring ? "Blurring…" : "The image is permanently blurred before it's posted — the board only ever sees the obscured version."}
                  </span>
                </span>
              </label>
            </>
          )}
        </div>

        <aside className="post-preview" style={styles.previewCol}>
          <div style={styles.groupLabel}>Live preview</div>
          <ItemCard item={previewItem} />
          <p style={styles.previewNote}>This is exactly how the post will look on the browse board.</p>
        </aside>
      </div>

      <div className="form-actions" style={styles.formActions}>
        <button style={styles.cancelBtn} onClick={onDone} disabled={saving}>Cancel</button>
        <button style={styles.postSubmit} disabled={saving || processingImage || blurring || (blurEnabled && !blurredImage)} onClick={submit}>
          {saving ? "Posting…" : "Post to board"}
        </button>
      </div>
    </div>
  );
}

// ============ student: my claims ============
function MyActivity({ user, claims }) {
  const myClaims = claims.filter((c) => c.claimant.id === user.id);

  return (
    <div>
      <h2 style={styles.sectionTitle}>My claims</h2>
      {myClaims.length === 0 ? (
        <div style={styles.emptyState}>You haven't claimed anything yet.</div>
      ) : (
        <div style={styles.claimList}>
          {myClaims.map((c) => (
            <div key={c.id} style={styles.claimRow}>
              <div>
                <div style={styles.claimItemTitle}>{c.itemTitle}</div>
                {c.message && <div style={styles.claimMsg}>"{c.message}"</div>}
                {c.proofPhotoUrl && (
                  <a href={c.proofPhotoUrl} target="_blank" rel="noreferrer" style={styles.claimProofLink}>📷 Photo proof attached ↗</a>
                )}
                <div style={styles.cardTime}>{timeAgo(c.createdAt)}</div>
              </div>
              <span style={{ ...styles.statusTag, ...statusTagStyle(c.status) }}>{c.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ admin: dashboard ============
function AdminDashboard({ items, claims }) {
  const openLost = items.filter((i) => i.type === "lost" && i.status !== "resolved").length;
  const openFound = items.filter((i) => i.type === "found" && i.status !== "resolved").length;
  const pendingClaims = claims.filter((c) => c.status === "pending").length;
  const resolved = items.filter((i) => i.status === "resolved").length;

  const stats = [
    { label: "Open lost reports", value: openLost, color: COLORS.rust },
    { label: "Open found reports", value: openFound, color: COLORS.mustard },
    { label: "Claims awaiting review", value: pendingClaims, color: COLORS.navy },
    { label: "Items resolved", value: resolved, color: COLORS.sage },
  ];

  const recentClaims = [...claims].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 5);

  return (
    <div>
      <h2 style={styles.sectionTitle}>Overview</h2>
      <div className="stat-grid" style={styles.statGrid}>
        {stats.map((s) => (
          <div key={s.label} className="stat-card" style={styles.statCard}>
            <div style={{ ...styles.statValue, color: s.color }}>{s.value}</div>
            <div style={styles.statLabel}>{s.label}</div>
          </div>
        ))}
      </div>

      <h2 style={{ ...styles.sectionTitle, marginTop: 30 }}>Recent claim activity</h2>
      {recentClaims.length === 0 ? (
        <div style={styles.emptyState}>No claims yet.</div>
      ) : (
        <div style={styles.claimList}>
          {recentClaims.map((c) => (
            <div key={c.id} style={styles.claimRow}>
              <div>
                <div style={styles.claimItemTitle}>{c.itemTitle}</div>
                <div style={styles.claimMsg}>{c.claimant.name} · {timeAgo(c.createdAt)}</div>
              </div>
              <span style={{ ...styles.statusTag, ...statusTagStyle(c.status) }}>{c.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ admin: claims queue ============
function ClaimsQueue({ claims, items, onDecide }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("oldest");
  const [photoOpen, setPhotoOpen] = useState(null);

  const pendingAll = claims.filter((c) => c.status === "pending");
  const decided = claims
    .filter((c) => c.status !== "pending")
    .sort((a, b) => new Date(b.resolvedAt || b.createdAt) - new Date(a.resolvedAt || a.createdAt));

  const oldestPending = pendingAll.length
    ? Math.min(...pendingAll.map((c) => new Date(c.createdAt).getTime()))
    : null;
  const decidedToday = decided.filter(
    (c) => c.resolvedAt && new Date(c.resolvedAt).toDateString() === new Date().toDateString()
  ).length;

  const q = query.trim().toLowerCase();
  const pending = pendingAll
    .filter((c) => {
      if (!q) return true;
      return (
        (c.itemTitle || "").toLowerCase().includes(q) ||
        (c.claimant.name || "").toLowerCase().includes(q) ||
        (c.claimant.studentId || "").toLowerCase().includes(q) ||
        (c.claimant.contact || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (sort === "oldest"
      ? new Date(a.createdAt) - new Date(b.createdAt)
      : new Date(b.createdAt) - new Date(a.createdAt)));

  const initials = (name) =>
    (name || "?")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("");

  const waitingDays = (iso) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

  return (
    <div>
      <h2 style={styles.sectionTitle}>Claims awaiting verification</h2>
    

      <div className="review-bar" style={styles.reviewBar}>
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Pending</span>
          <span style={styles.reviewMetricValue}>{pendingAll.length}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Longest wait</span>
          <span style={styles.reviewMetricValue}>{oldestPending ? timeAgo(new Date(oldestPending).toISOString()) : "—"}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Decided today</span>
          <span style={styles.reviewMetricValue}>{decidedToday}</span>
        </div>
      </div>

      <div className="toolbar" style={styles.toolbar}>
        <input
          className="toolbar-search"
          style={styles.toolbarSearch}
          placeholder="Search item, claimant, student ID, or contact…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search claims"
        />
        <div className="toolbar-right" style={styles.toolbarRight}>
          <span style={styles.resultCount}>{pending.length} of {pendingAll.length} shown</span>
          <div className="segmented" style={styles.segmented} role="group" aria-label="Sort claims">
            <button
              type="button"
              aria-pressed={sort === "oldest"}
              style={{ ...styles.segmentedBtn, ...(sort === "oldest" ? styles.segmentedBtnActive : {}) }}
              onClick={() => setSort("oldest")}
            >
              Oldest first
            </button>
            <button
              type="button"
              aria-pressed={sort === "newest"}
              style={{ ...styles.segmentedBtn, ...(sort === "newest" ? styles.segmentedBtnActive : {}) }}
              onClick={() => setSort("newest")}
            >
              Newest first
            </button>
          </div>
        </div>
      </div>

      {pendingAll.length === 0 ? (
        <div style={styles.emptyState}>No claims to review right now.</div>
      ) : pending.length === 0 ? (
        <div style={styles.emptyState}>No pending claims match “{query.trim()}”.</div>
      ) : (
        <div className="app-grid" style={styles.grid}>
          {pending.map((c) => {
            const item = items.find((it) => it.id === c.itemId);
            const contact = c.claimant.contact || "";
            const contactHref = contact.includes("@") ? `mailto:${contact}` : `tel:${contact}`;
            return (
              <div key={c.id} className="app-claim-card" style={styles.claimCard}>
                <div style={styles.cardTop}>
                  <span style={styles.queueTag}>Awaiting review</span>
                  <span style={{ ...styles.waitTag, ...(waitingDays(c.createdAt) >= 3 ? styles.waitTagAged : {}) }}>
                    waiting {timeAgo(c.createdAt)}
                  </span>
                </div>

                <div style={styles.cardIdentity}>
                  {item && item.image ? (
                    <img src={item.image} alt={c.itemTitle} style={styles.cardImageSm} />
                  ) : (
                    <div style={styles.cardImageFallback}>No photo</div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <h3 style={styles.cardTitle}>{c.itemTitle}</h3>
                    <div style={styles.cardMetaLine}>
                      {item ? `${item.location || "Location not set"} · ${item.category}` : "Original post removed from the board"}
                    </div>
                    {item && item.description && (
                      <p style={{ ...styles.cardDesc, margin: "6px 0 0", fontSize: 12.5 }}>{item.description}</p>
                    )}
                  </div>
                </div>

                <div style={styles.claimantRow}>
                  <span style={styles.avatar}>{initials(c.claimant.name)}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={styles.claimantName}>{c.claimant.name}</div>
                    <div style={styles.claimantMeta}>
                      {c.claimant.studentId || "No student ID"}
                      {contact && (
                        <>
                          {" · "}
                          <a href={contactHref} style={styles.contactLink}>{contact}</a>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="app-proof-panel" style={styles.proofPanel}>
                  <div style={styles.proofPanelHead}>
                    <span style={styles.proofPanelTitle}>Claimant's evidence</span>
                    <span style={styles.proofPanelBadge}>{c.proofPhotoUrl ? "Written + photo" : "Written only"}</span>
                  </div>
                  <p style={styles.proofText}>{c.message ? `“${c.message}”` : "No written detail was provided."}</p>
                  {c.proofPhotoUrl && (
                    <button
                      type="button"
                      style={styles.proofThumbBtn}
                      onClick={() => setPhotoOpen(c.proofPhotoUrl)}
                      aria-label="Enlarge photo proof"
                    >
                      <img src={c.proofPhotoUrl} alt="Photo proof" style={styles.claimProofPhoto} />
                      <span style={styles.proofHint}>Open full-size photo</span>
                    </button>
                  )}
                </div>

                <div style={styles.cardFooter}>
                  <button style={styles.resolveBtn} onClick={() => onDecide(c, "approved")}>Approve &amp; release</button>
                  <button style={styles.deleteBtn} onClick={() => onDecide(c, "rejected")}>Reject</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      

      {photoOpen && (
        <div className="overlay-pad" style={styles.overlay} onClick={() => setPhotoOpen(null)}>
          <div className="lightbox-card" style={styles.lightbox} onClick={(e) => e.stopPropagation()}>
            <img src={photoOpen} alt="Photo proof enlarged" style={styles.lightboxImg} />
            <button style={styles.closePanelBtn} onClick={() => setPhotoOpen(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============ admin: all items ============
function AdminItems({ items, claims, onRemove }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("all");
  const [confirmId, setConfirmId] = useState(null);
  const [removing, setRemoving] = useState(false);

  const lost = items.filter((it) => it.type === "lost").length;
  const found = items.filter((it) => it.type === "found").length;
  const resolved = items.filter((it) => it.status === "resolved").length;

  const q = query.trim().toLowerCase();
  const filtered = items
    .filter((it) => {
      if (type !== "all" && it.type !== type) return false;
      if (status !== "all" && it.status !== status) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.location.toLowerCase().includes(q) ||
        (it.category || "").toLowerCase().includes(q) ||
        it.postedBy.name.toLowerCase().includes(q) ||
        (it.postedBy.studentId || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => new Date(b.postedAt) - new Date(a.postedAt));

  const remove = async (id) => {
    setRemoving(true);
    try {
      await onRemove(id);
    } finally {
      setRemoving(false);
      setConfirmId(null);
    }
  };

  const resetFilters = () => {
    setQuery("");
    setType("all");
    setStatus("all");
  };

  return (
    <div>
      <h2 style={styles.sectionTitle}>All reports</h2>
      

      <div className="review-bar metrics-4" style={styles.reviewBar}>
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Total</span>
          <span style={styles.reviewMetricValue}>{items.length}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Lost</span>
          <span style={styles.reviewMetricValue}>{lost}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Found</span>
          <span style={styles.reviewMetricValue}>{found}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Resolved</span>
          <span style={styles.reviewMetricValue}>{resolved}</span>
        </div>
      </div>

      <div className="toolbar" style={styles.toolbar}>
        <input
          className="toolbar-search"
          style={styles.toolbarSearch}
          placeholder="Search item, location, category, or reporter…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search items"
        />
        <div className="toolbar-right" style={styles.toolbarRight}>
          <div className="segmented" style={styles.segmented} role="group" aria-label="Filter by type">
            {[["all", "All types"], ["lost", "Lost"], ["found", "Found"]].map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={type === key}
                style={{ ...styles.segmentedBtn, ...(type === key ? styles.segmentedBtnActive : {}) }}
                onClick={() => setType(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="segmented" style={styles.segmented} role="group" aria-label="Filter by status">
            {[["all", "Any status"], ["open", "Open"], ["resolved", "Resolved"]].map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={status === key}
                style={{ ...styles.segmentedBtn, ...(status === key ? styles.segmentedBtnActive : {}) }}
                onClick={() => setStatus(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div style={styles.resultRow}>
        <span style={styles.resultCount}>{filtered.length} of {items.length} reports</span>
        {(q || type !== "all" || status !== "all") && (
          <button type="button" style={styles.clearFiltersBtn} onClick={resetFilters}>Clear filters</button>
        )}
      </div>

      {items.length === 0 ? (
        <div style={styles.emptyState}>No items on the board yet.</div>
      ) : filtered.length === 0 ? (
        <div style={styles.emptyState}>No reports match these filters.</div>
      ) : (
        <div className="app-grid" style={styles.grid}>
          {filtered.map((it) => {
            const pending = claims.filter((c) => c.itemId === it.id && c.status === "pending").length;
            return (
              <ItemCard key={it.id} item={it} showReporter pendingClaims={pending}>
                {confirmId === it.id ? (
                  <div style={styles.confirmRemove}>
                    <span style={styles.confirmText}>
                      Remove “{it.title}” and its claims? This can't be undone.
                    </span>
                    <div style={styles.confirmActions}>
                      <button style={styles.dangerBtn} disabled={removing} onClick={() => remove(it.id)}>
                        {removing ? "Removing…" : "Yes, remove"}
                      </button>
                      <button style={styles.keepBtn} disabled={removing} onClick={() => setConfirmId(null)}>Keep</button>
                    </div>
                  </div>
                ) : (
                  <button style={styles.deleteBtn} onClick={() => setConfirmId(it.id)}>Remove</button>
                )}
              </ItemCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============ admin: history log ============
function HistoryLog({ items, claims }) {
  const [query, setQuery] = useState("");
  const [decision, setDecision] = useState("all");

  const resolvedItems = items
    .filter((it) => it.status === "resolved")
    .sort((a, b) => new Date(b.resolvedAt) - new Date(a.resolvedAt));
  const decidedClaims = claims
    .filter((c) => c.status !== "pending")
    .sort((a, b) => new Date(b.resolvedAt || b.createdAt) - new Date(a.resolvedAt || a.createdAt));

  const approved = decidedClaims.filter((c) => c.status === "approved").length;
  const rejected = decidedClaims.filter((c) => c.status === "rejected").length;

  const q = query.trim().toLowerCase();
  const visibleItems = resolvedItems.filter((it) => {
    if (!q) return true;
    return (
      it.title.toLowerCase().includes(q) ||
      (it.location || "").toLowerCase().includes(q) ||
      (it.category || "").toLowerCase().includes(q) ||
      it.postedBy.name.toLowerCase().includes(q) ||
      (it.postedBy.studentId || "").toLowerCase().includes(q) ||
      (it.resolvedFor || "").toLowerCase().includes(q)
    );
  });
  const visibleClaims = decidedClaims.filter((c) => {
    if (decision !== "all" && c.status !== decision) return false;
    if (!q) return true;
    return (
      (c.itemTitle || "").toLowerCase().includes(q) ||
      (c.claimant.name || "").toLowerCase().includes(q) ||
      (c.claimant.studentId || "").toLowerCase().includes(q) ||
      (c.claimant.contact || "").toLowerCase().includes(q)
    );
  });

  const initials = (name) =>
    (name || "?")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("");

  const resetFilters = () => {
    setQuery("");
    setDecision("all");
  };

  return (
    <div>
      <h2 style={styles.sectionTitle}>History log</h2>


      <div className="review-bar metrics-4" style={styles.reviewBar}>
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Resolved items</span>
          <span style={styles.reviewMetricValue}>{resolvedItems.length}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Approved</span>
          <span style={styles.reviewMetricValue}>{approved}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Rejected</span>
          <span style={styles.reviewMetricValue}>{rejected}</span>
        </div>
        <span className="review-divider" style={styles.reviewDivider} />
        <div className="review-metric" style={styles.reviewMetric}>
          <span style={styles.reviewMetricLabel}>Decisions</span>
          <span style={styles.reviewMetricValue}>{decidedClaims.length}</span>
        </div>
      </div>

      <div className="toolbar" style={styles.toolbar}>
        <input
          className="toolbar-search"
          style={styles.toolbarSearch}
          placeholder="Search item, reporter, claimant, or contact…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search history"
        />
        <div className="toolbar-right" style={styles.toolbarRight}>
          <div className="segmented" style={styles.segmented} role="group" aria-label="Filter decisions">
            {[["all", "All decisions"], ["approved", "Approved"], ["rejected", "Rejected"]].map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={decision === key}
                style={{ ...styles.segmentedBtn, ...(decision === key ? styles.segmentedBtnActive : {}) }}
                onClick={() => setDecision(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="sectionHead" style={styles.sectionHead}>
        <h2 style={{ ...styles.sectionTitle, margin: 0 }}>Resolved items</h2>
        <span style={styles.resultCount}>{visibleItems.length} of {resolvedItems.length} items</span>
      </div>
      {resolvedItems.length === 0 ? (
        <div style={styles.emptyState}>Nothing resolved yet.</div>
      ) : visibleItems.length === 0 ? (
        <div style={styles.emptyState}>No resolved items match your search.</div>
      ) : (
        <div className="app-grid" style={styles.grid}>
          {visibleItems.map((it) => <ItemCard key={it.id} item={it} showReporter />)}
        </div>
      )}

      <div className="sectionHead" style={styles.sectionHead}>
        <h2 style={{ ...styles.sectionTitle, margin: 0 }}>Claim decisions</h2>
        <span style={styles.resultCount}>{visibleClaims.length} of {decidedClaims.length} decisions</span>
      </div>
      {decidedClaims.length === 0 ? (
        <div style={styles.emptyState}>No decisions logged yet.</div>
      ) : visibleClaims.length === 0 ? (
        <div style={styles.emptyState}>No decisions match these filters.</div>
      ) : (
        <div className="history-table" style={styles.historyTable}>
          <div className="history-head" style={styles.historyHeadRow}>
            <span>Item</span>
            <span>Claimant</span>
            <span>Decided</span>
            <span style={{ textAlign: "right" }}>Decision</span>
          </div>
          {visibleClaims.map((c) => (
            <div key={c.id} className="history-row" style={styles.historyRow}>
              <div className="h-item" style={{ minWidth: 0 }}>
                <div style={styles.claimItemTitle}>{c.itemTitle}</div>
              </div>
              <div className="h-claimant" style={styles.historyClaimant}>
                <span style={styles.historyAvatar}>{initials(c.claimant.name)}</span>
                <div style={{ minWidth: 0 }}>
                  <div style={styles.historyClaimantName}>{c.claimant.name}</div>
                  <div style={styles.decidedMeta}>{c.claimant.studentId || "No student ID"}</div>
                </div>
              </div>
              <div className="h-when" style={styles.decidedMeta}>
                {c.resolvedAt ? timeAgo(c.resolvedAt) : timeAgo(c.createdAt)}
              </div>
              <div className="h-decision" style={{ textAlign: "right" }}>
                <span style={{ ...styles.statusTag, ...statusTagStyle(c.status) }}>{c.status}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {(q || decision !== "all") && (
        <button type="button" style={{ ...styles.clearFiltersBtn, marginTop: 14 }} onClick={resetFilters}>
          Clear filters
        </button>
      )}
    </div>
  );
}

// ============ staff accounts ============
function AccountsPanel({ user, onFlash }) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [staffId, setStaffId] = useState("");
  const [contact, setContact] = useState("");
  const [role, setRole] = useState("SSG_Officer");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null);
  const [pwTarget, setPwTarget] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [rowBusy, setRowBusy] = useState(false);
  const [rowError, setRowError] = useState("");

  const load = useCallback(async () => {
    if (user.role !== "admin") { setLoading(false); return; }
    try {
      setList(await sbFetchAdmins(user.id));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [user.id, user.role]);

  useEffect(() => { load(); }, [load]);

  const initials = (value) =>
    (value || "?")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("");

  if (user.role !== "admin") {
    return (
      <div style={styles.emptyState}>
        Staff accounts are managed by an administrator only.
      </div>
    );
  }

  const submit = async () => {
    setError("");
    if (!name.trim()) return setError("Enter the account holder's full name.");
    if (!staffId.trim()) return setError("Enter a staff ID.");
    if (!contact.trim()) return setError("Enter a contact email or phone.");
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirm) return setError("The passwords don't match.");
    setBusy(true);
    try {
      await sbCreateAdmin({
        name: name.trim(),
        staffId: staffId.trim(),
        contact: contact.trim(),
        password,
        role,
        requesterId: user.id,
      });
      onFlash?.(`${STAFF_ROLE_LABELS[role] || "Staff"} account created for ${name.trim()}.`);
      setName(""); setStaffId(""); setContact(""); setPassword(""); setConfirm(""); setRole("SSG_Officer");
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const runRowAction = async (fn, message) => {
    setRowError("");
    setRowBusy(true);
    try {
      await fn();
      onFlash?.(message);
      setEditing(null);
      setPwTarget(null);
      setConfirmDelete(null);
      await load();
    } catch (e) {
      setRowError(e.message);
    } finally {
      setRowBusy(false);
    }
  };

  const saveEdit = (account) => {
    if (!editing.name.trim()) return setRowError("Enter the account holder's full name.");
    if (!editing.contact.trim()) return setRowError("Enter a contact email or phone.");
    runRowAction(
      () => sbUpdateAdmin({
        id: account.id,
        name: editing.name.trim(),
        contact: editing.contact.trim(),
        role: account.role === "admin" ? undefined : editing.role,
        requesterId: user.id,
      }),
      `${editing.name.trim()}'s details were updated.`
    );
  };

  const savePassword = (account) => {
    if (!pwTarget.password || pwTarget.password.length < 8) {
      return setRowError("Password must be at least 8 characters.");
    }
    runRowAction(
      () => sbSetAdminPassword({ id: account.id, password: pwTarget.password, requesterId: user.id }),
      `Password reset for ${account.name}.`
    );
  };

  const normalizedQuery = query.trim().toLowerCase();
  const visible = normalizedQuery
    ? list.filter((a) =>
        [a.name, a.staffId, a.contact, STAFF_ROLE_LABELS[a.role] || a.role]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(normalizedQuery))
      )
    : list;

  const stats = [
    { key: "total", label: "Total accounts", value: list.length, color: COLORS.ink },
    { key: "active", label: "Active", value: list.filter((a) => a.isActive !== false).length, color: COLORS.sage },
    { key: "ssg", label: "SSG officers", value: list.filter((a) => a.role === "SSG_Officer").length, color: COLORS.mustard },
    { key: "osds", label: "OSDS staff", value: list.filter((a) => a.role === "OSDS_staff").length, color: COLORS.rust },
  ];

  return (
    <div>
      <h2 style={styles.sectionTitle}>Admins accounts</h2>
      

      <div className="accounts-stats">
        {stats.map((s) => (
          <div key={s.key} style={styles.accountStat}>
            <div style={{ ...styles.accountStatValue, color: s.color }}>{s.value}</div>
            <div style={styles.accountStatLabel}>{s.label}</div>
          </div>
        ))}
      </div>

      <div className="accounts-grid">
        <div style={styles.card}>
          <h3 style={styles.accountsTitle}>New account</h3>
          <label style={styles.label}>Full name
            <input style={styles.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ana Reyes" />
          </label>
          <label style={styles.label}>Admin ID
            <input style={styles.input} value={staffId} onChange={(e) => setStaffId(e.target.value)} placeholder="e.g. SSG-004, OSDS-002" />
          </label>
          <label style={styles.label}>Contact info
            <input style={styles.input} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email or phone" />
          </label>
          <label style={styles.label}>Role
            <select style={{ ...styles.select, display: "block", width: "100%", marginTop: 5, boxSizing: "border-box" }} value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="SSG_Officer">SSG Officer</option>
              <option value="OSDS_staff">OSDS Staff</option>
            </select>
          </label>
          <label style={styles.label}>Password
            <input style={styles.input} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
          </label>
          <label style={styles.label}>Confirm password
            <input style={styles.input} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Re-enter the password" />
          </label>
          {error && <div style={styles.formError}>{error}</div>}
          <button style={styles.submitBtnWide} disabled={busy} onClick={submit}>
            {busy ? "Creating account…" : "Create account"}
          </button>
        </div>

        <div>
          <div style={styles.sectionHead}>
            <h2 style={{ ...styles.sectionTitle, margin: 0 }}>Existing accounts</h2>
            <span style={styles.resultCount}>{visible.length} of {list.length} account{list.length === 1 ? "" : "s"}</span>
          </div>
          <input
            style={{ ...styles.input, marginBottom: 14 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, staff ID, contact, or role"
            aria-label="Search staff accounts"
          />

          {rowError && <div style={{ ...styles.formError, marginBottom: 12 }}>{rowError}</div>}

          {loading ? (
            <div style={styles.emptyState}>Loading accounts…</div>
          ) : list.length === 0 ? (
            <div style={styles.emptyState}>No staff accounts yet.</div>
          ) : visible.length === 0 ? (
            <div style={styles.emptyState}>No accounts match “{query.trim()}”.</div>
          ) : (
            <div style={styles.accountsList}>
              {visible.map((a) => {
                const isSelf = a.id === user.id || a.staffId === user.id;
                const isAdmin = a.role === "admin";
                const isEditing = editing?.id === a.id;
                const isResetting = pwTarget?.id === a.id;
                return (
                  <div key={a.id} style={styles.accountCard}>
                    <div style={styles.accountTop}>
                      <span style={styles.historyAvatar}>{initials(a.name)}</span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={styles.historyClaimantName}>
                          {a.name}{isSelf ? <span style={styles.accountSelfTag}>you</span> : null}
                        </div>
                        <div style={styles.decidedMeta}>
                          {a.staffId}{a.contact ? ` · ${a.contact}` : ""}
                        </div>
                      </div>
                      <div style={styles.accountRowMeta}>
                        <span style={{ ...styles.statusTag, ...roleTagStyle(a.role) }}>{STAFF_ROLE_LABELS[a.role] || a.role}</span>
                        <span style={{ ...styles.statusTag, ...(a.isActive === false ? statusTagStyle("rejected") : statusTagStyle("approved")) }}>
                          {a.isActive === false ? "inactive" : "active"}
                        </span>
                      </div>
                    </div>

                    {isEditing ? (
                      <div style={styles.accountEditor}>
                        <div className="account-editor-grid">
                          <label style={styles.inlineLabel}>Full name
                            <input style={styles.input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                          </label>
                          <label style={styles.inlineLabel}>Contact info
                            <input style={styles.input} value={editing.contact} onChange={(e) => setEditing({ ...editing, contact: e.target.value })} />
                          </label>
                          <label style={styles.inlineLabel}>Role
                            <select
                              style={{ ...styles.select, display: "block", width: "100%", marginTop: 5, boxSizing: "border-box" }}
                              value={editing.role}
                              disabled={isAdmin}
                              onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                            >
                              <option value="SSG_Officer">SSG Officer</option>
                              <option value="OSDS_staff">OSDS Staff</option>
                              {isAdmin && <option value="admin">Administrator</option>}
                            </select>
                          </label>
                        </div>
                        <div style={styles.accountEditorActions}>
                          <button style={styles.miniBtn} disabled={rowBusy} onClick={() => saveEdit(a)}>Save changes</button>
                          <button style={{ ...styles.miniBtnGhost }} disabled={rowBusy} onClick={() => { setEditing(null); setRowError(""); }}>Cancel</button>
                        </div>
                      </div>
                    ) : isResetting ? (
                      <div style={styles.accountEditor}>
                        <label style={styles.inlineLabel}>New password for {a.name}
                          <input
                            style={styles.input}
                            type="password"
                            autoComplete="new-password"
                            value={pwTarget.password}
                            onChange={(e) => setPwTarget({ ...pwTarget, password: e.target.value })}
                            placeholder="At least 8 characters"
                          />
                        </label>
                        <div style={styles.accountEditorActions}>
                          <button style={styles.miniBtn} disabled={rowBusy} onClick={() => savePassword(a)}>Set password</button>
                          <button style={{ ...styles.miniBtnGhost }} disabled={rowBusy} onClick={() => { setPwTarget(null); setRowError(""); }}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <div style={styles.accountFooter}>
                        <div style={styles.accountMetaFootnote}>
                          Added {a.createdAt ? new Date(a.createdAt).toLocaleDateString() : "—"}
                          {a.isActive === false ? " · sign-in blocked" : ""}
                        </div>
                        <div style={styles.accountActions}>
                          <button style={styles.miniBtnGhost} onClick={() => { setRowError(""); setPwTarget(null); setConfirmDelete(null); setEditing({ id: a.id, name: a.name, contact: a.contact, role: a.role }); }}>
                            Edit
                          </button>
                          <button style={styles.miniBtnGhost} onClick={() => { setRowError(""); setEditing(null); setConfirmDelete(null); setPwTarget({ id: a.id, password: "" }); }}>
                            Reset password
                          </button>
                          {!isAdmin && !isSelf && (
                            <>
                              <button
                                style={styles.miniBtnGhost}
                                disabled={rowBusy}
                                onClick={() => runRowAction(
                                  () => sbToggleAdmin({ id: a.id, requesterId: user.id }),
                                  `${a.name}'s account is now ${a.isActive === false ? "active" : "inactive"}.`
                                )}
                              >
                                {a.isActive === false ? "Activate" : "Deactivate"}
                              </button>
                              {confirmDelete === a.id ? (
                                <>
                                  <button
                                    style={styles.miniBtnDanger}
                                    disabled={rowBusy}
                                    onClick={() => runRowAction(
                                      () => sbDeleteAdmin({ id: a.id, requesterId: user.id }),
                                      `${a.name}'s account was deleted.`
                                    )}
                                  >
                                    Confirm delete
                                  </button>
                                  <button style={styles.miniBtnGhost} onClick={() => setConfirmDelete(null)}>Keep</button>
                                </>
                              ) : (
                                <button style={styles.miniBtnDangerGhost} onClick={() => setConfirmDelete(a.id)}>Delete</button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function roleTagStyle(role) {
  if (role === "admin") return { background: "rgba(201,212,255,0.18)", color: "#dbe3ff" };
  if (role === "SSG_Officer") return { background: COLORS.mustardTint, color: COLORS.mustard };
  return { background: COLORS.sageTint, color: COLORS.sage };
}

// ============ shared item card ============
function ItemCard({ item, children, pendingClaims, showReporter }) {
  const isLost = item.type === "lost";
  return (
    <div className="item-card" style={{ ...styles.card, ...(item.image ? styles.cardWithImage : {}), borderTop: `5px solid ${isLost ? COLORS.rust : COLORS.mustard}` }}>
      {item.image && (
        <div style={styles.cardImageWrap}>
          <img className="item-photo" src={item.image} alt={item.title} style={styles.cardImage} loading="lazy" />
        </div>
      )}
      <div style={styles.cardBody}>
        <div style={styles.cardTop}>
          <span style={{ ...styles.tag, background: isLost ? COLORS.rustTint : COLORS.mustardTint, color: isLost ? COLORS.rust : COLORS.mustard }}>
            {isLost ? "Lost" : "Found"}
          </span>
          <span style={styles.cardTime}>{timeAgo(item.postedAt)}</span>
        </div>
        <h3 style={styles.cardTitle}>{item.title}</h3>
        {item.description && <p style={styles.cardDesc}>{item.description}</p>}
        <div style={styles.cardMeta}>
          <div style={styles.metaRow}><span style={styles.metaLabel}>Where</span><span>{item.location}</span></div>
          <div style={styles.metaRow}><span style={styles.metaLabel}>Category</span><span>{item.category}</span></div>
          {showReporter && (
            <div style={styles.metaRow}>
              <span style={styles.metaLabel}>Reported by</span>
              <span>{item.postedBy.name}{item.postedBy.studentId ? ` (${item.postedBy.studentId})` : ""}</span>
            </div>
          )}
          {item.status === "resolved" && item.resolvedFor && (
            <div style={styles.metaRow}><span style={styles.metaLabel}>Released to</span><span>{item.resolvedFor}</span></div>
          )}
        </div>
        {pendingClaims > 0 && <div style={styles.pendingNote}>{pendingClaims} claim{pendingClaims > 1 ? "s" : ""} pending review</div>}
        {item.status === "resolved" ? <div style={styles.resolvedNote}>Resolved · {timeAgo(item.resolvedAt)}</div> : <div style={styles.cardActions}>{children}</div>}
      </div>
    </div>
  );
}

function statusTagStyle(status) {
  if (status === "approved") return { background: COLORS.sageTint, color: COLORS.sage };
  if (status === "rejected") return { background: COLORS.rustTint, color: COLORS.rust };
  return { background: COLORS.mustardTint, color: COLORS.mustard };
}

function GlobalStyle() {
  return (
    <style>{`
      @keyframes popIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes slideIn { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }
      .item-card .item-photo { transition: transform 0.35s ease; }
      .item-card:hover .item-photo { transform: scale(1.03); }
      @media (prefers-reduced-motion: reduce) {
        .item-card .item-photo { transition: none; }
        .item-card:hover .item-photo { transform: none; }
      }

      /* ==== staff accounts ==== */
      .accounts-grid { display: grid; grid-template-columns: minmax(0, 370px) minmax(0, 1fr); gap: 22px; align-items: start; }
      .accounts-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
      .account-editor-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; align-items: start; }
      @media (max-width: 900px) {
        .accounts-grid { grid-template-columns: 1fr; gap: 18px; }
        .accounts-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .account-editor-grid { grid-template-columns: 1fr; }
      }

      /* ==== responsive base ==== */
      * { -webkit-tap-highlight-color: rgba(255,255,255,0.08); }
      img, video { max-width: 100%; }
      @media (max-width: 900px) {
        .app-page { background-attachment: scroll !important; }
      }

      /* tablets and small laptops */
      @media (max-width: 760px) {
        .app-header { padding: 20px 18px 12px !important; }
        .app-title { font-size: 32px !important; }
        .app-nav { padding: 0 18px !important; }
        .app-nav-inner {
          flex-wrap: nowrap !important; overflow-x: auto; -webkit-overflow-scrolling: touch;
          scrollbar-width: none; margin-bottom: 16px !important; padding-bottom: 2px;
        }
        .app-nav-inner::-webkit-scrollbar { display: none; }
        .app-nav-inner > button { flex: 0 0 auto; }
        .app-main { padding: 0 18px !important; }
        .app-footer { padding: 0 18px !important; }
        .app-grid { gap: 16px !important; }
        .review-bar { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px !important; padding: 12px 14px !important; }
        .review-divider { display: none !important; }
        .review-metric { flex-direction: column !important; align-items: flex-start !important; gap: 2px !important; }
        .metrics-4 { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        .toolbar { flex-direction: column !important; align-items: stretch !important; gap: 10px !important; }
        .toolbar-search { flex: 1 1 auto !important; max-width: none !important; width: 100%; }
        .toolbar-right { flex-direction: column !important; align-items: stretch !important; gap: 8px !important; }
        .toolbar-right .resultCount, .toolbar-right > span { align-self: flex-start; }
        .segmented { width: 100%; }
        .segmented button { flex: 1 1 0; }
        .app-claim-card { padding: 15px !important; }
        .app-proof-panel { padding: 10px 12px !important; }
        .row-split { flex-direction: column !important; gap: 0 !important; }
        .history-row {
          grid-template-columns: minmax(0, 1fr) auto !important; gap: 6px 10px !important;
          padding: 12px 14px !important; align-items: start !important;
        }
        .history-head { display: none !important; }
        .h-item { grid-column: 1 / 2; grid-row: 1; }
        .h-decision { grid-column: 2 / 3; grid-row: 1; justify-self: end; }
        .h-claimant { grid-column: 1 / 2; grid-row: 2; }
        .h-when { grid-column: 2 / 3; grid-row: 2; justify-self: end; align-self: center; }
        .modal-card { padding: 18px !important; }
        .overlay-pad { padding: 12px !important; }
        .form-actions > button { flex: 1 1 auto; }
        .stat-grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)) !important; gap: 12px !important; }
        .stat-card { padding: 16px 14px !important; }
        .notif-panel { width: auto !important; left: 12px; right: 12px; top: 70px !important; }
        .app-toast { margin-left: 18px !important; margin-right: 18px !important; }
        input, select, textarea { font-size: 16px !important; }
      }

      /* compact phones */
      @media (max-width: 640px) {
        .app-header { padding: 16px 14px 10px !important; }
        .app-title { font-size: 28px !important; }
        .app-header-inner { gap: 10px !important; }
        .app-user-name { max-width: 40vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
        .app-nav { padding: 0 14px !important; }
        .app-main { padding: 0 14px !important; }
        .app-footer { padding: 0 14px !important; }
        .app-grid { grid-template-columns: 1fr !important; }
        .app-toast { margin-left: 14px !important; margin-right: 14px !important; }
        .sectionHead { margin: 24px 0 10px !important; }
        .decided-head { display: none !important; }
        .decided-row {
          grid-template-columns: minmax(0, 1fr) auto !important; gap: 4px 10px !important;
          padding: 12px 14px !important; align-items: start !important;
        }
        .decided-claimant { grid-column: 1 / 2; grid-row: 2; }
        .decided-decision { grid-column: 2 / 3; grid-row: 1; justify-self: end; }
      }

      /* narrow phones */
      @media (max-width: 380px) {
        .app-title { font-size: 24px !important; }
        .review-bar { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        .auth-card, .post-card { padding: 16px !important; }
        .app-claim-card { padding: 12px !important; }
        .form-actions > button { flex-basis: 100%; }
      }
      html, body { margin: 0; }
      body { background: #0d102e; color-scheme: dark; }
      .auth-shell {
        width: 100%; max-width: 1060px; margin: 0 auto; box-sizing: border-box;
        display: grid; grid-template-columns: 1.05fr 0.95fr; gap: clamp(28px, 5vh, 52px); align-items: center;
        padding: clamp(14px, 4vh, 48px) 24px;
      }
      .auth-brand-mobile {
        display: none; align-items: center; gap: 8px; margin-bottom: 12px;
        font-family: system-ui, -apple-system, sans-serif; font-size: 11px; font-weight: 700;
        letter-spacing: 0.1em; text-transform: uppercase; color: rgba(255,255,255,0.8);
      }
      @media (max-width: 920px) {
        .auth-shell { grid-template-columns: 1fr; gap: 0; max-width: 520px; padding: clamp(14px, 3vh, 32px) 20px; }
        .auth-hero { display: none !important; }
        .auth-brand-mobile { display: flex; }
      }
      @media (max-height: 800px) {
        .auth-shell { padding: 18px 24px; gap: 36px; }
        .auth-hero { gap: 13px; }
        .auth-hero-title { font-size: 38px !important; }
        .auth-hero-text { font-size: 14px !important; }
        .auth-hero-list { gap: 9px; }
        .auth-hero-item-text { font-size: 12px !important; }
      }
      @media (max-height: 700px) {
        .auth-shell { padding: 12px 24px; gap: 28px; }
        .auth-note { display: none; }
        .auth-hero-proof { display: none !important; }
        .auth-hero-title { font-size: 32px !important; }
        .auth-hero-text { font-size: 13px !important; }
        .auth-hero { gap: 11px !important; }
        .auth-hero-list { gap: 7px !important; }
        .auth-hero-list li { gap: 9px !important; }
      }
      @media (max-height: 620px) {
        .auth-shell { padding: 10px 20px; gap: 22px; }
        .auth-hero-text { display: none !important; }
        .auth-hero-title { font-size: 26px !important; }
        .auth-hero { gap: 9px !important; }
      }
      .post-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr); gap: 28px; align-items: start; }
      .post-form { min-width: 0; }
      @media (max-width: 900px) {
        .post-grid { grid-template-columns: 1fr; gap: 22px; }
        .post-preview { position: static !important; }
        .post-card { padding: 20px !important; }
      }
      input:focus, select:focus, textarea:focus { outline: 2px solid rgba(170,195,255,0.8); outline-offset: 2px; }
      input, select, textarea { -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); }
      ::placeholder { color: rgba(233,238,255,0.5); }
      select option { background: #1b1f47; color: #eef1ff; }
      button { cursor: pointer; transition: transform 0.15s ease, background 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease; }
      button:hover:not(:disabled) { transform: translateY(-1px); }
      button:active:not(:disabled) { transform: translateY(0); }
      ::-webkit-scrollbar { width: 10px; height: 10px; }
      ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.22); border-radius: 999px; }
      ::-webkit-scrollbar-track { background: transparent; }
    `}</style>
  );
}

// ============ design tokens ============
const COLORS = {
  ink: "#eef1ff",
  inkSoft: "rgba(230,236,255,0.72)",
  navy: "#ffffff",
  rust: "#ff9c86",
  rustTint: "rgba(255,124,97,0.22)",
  mustard: "#ffd479",
  mustardTint: "rgba(255,206,102,0.20)",
  sage: "#8ef0c2",
  sageTint: "rgba(92,226,164,0.20)",
  paper: "rgba(255,255,255,0.10)",
};

const ON_LIGHT = "#191d3f";

// Frosted glass surface: translucent fill, blur, hairline light border, inner highlight.
const glass = (bg = COLORS.paper, blur = 18) => ({
  background: bg,
  backdropFilter: `blur(${blur}px) saturate(170%)`,
  WebkitBackdropFilter: `blur(${blur}px) saturate(170%)`,
  border: "1px solid rgba(255,255,255,0.28)",
  boxShadow: "0 8px 32px rgba(6,9,32,0.38), inset 0 1px 0 rgba(255,255,255,0.35)",
});

const sansFont = "system-ui, -apple-system, sans-serif";
const serifFont = "'Iowan Old Style','Palatino Linotype',Georgia,serif";

const styles = {
  page: {
    minHeight: "100vh",
    boxSizing: "border-box",
    background:
      "radial-gradient(55% 50% at 12% 10%, rgba(139,102,255,0.80) 0%, rgba(139,102,255,0) 62%)," +
      "radial-gradient(50% 45% at 88% 6%, rgba(255,106,193,0.58) 0%, rgba(255,106,193,0) 62%)," +
      "radial-gradient(55% 50% at 82% 92%, rgba(46,230,214,0.48) 0%, rgba(46,230,214,0) 62%)," +
      "radial-gradient(60% 55% at 10% 92%, rgba(79,140,255,0.62) 0%, rgba(79,140,255,0) 65%)," +
      "linear-gradient(140deg, #131736 0%, #171a3f 45%, #0d1430 100%)",
    backgroundAttachment: "fixed",
    fontFamily: serifFont, color: COLORS.ink, paddingBottom: 48,
  },
  loadingText: { fontFamily: sansFont, color: COLORS.inkSoft },

  brandDot: { width: 8, height: 8, borderRadius: "50%", background: "linear-gradient(135deg, #a78bfa, #22d3ee)", boxShadow: "0 0 12px rgba(167,139,250,0.9)" },
  hero: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 22 },
  heroBadge: {
    fontFamily: sansFont, fontSize: 11.5, fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase",
    color: "rgba(255,255,255,0.82)", padding: "6px 12px", borderRadius: 999,
    background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.26)",
    backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)",
  },
  heroTitle: { fontSize: 46, lineHeight: 1.08, margin: 0, color: "#fff", fontWeight: 700, letterSpacing: "-0.03em", textShadow: "0 6px 30px rgba(90,70,210,0.5)" },
  heroText: { margin: 0, fontFamily: sansFont, fontSize: 15, lineHeight: 1.65, color: "rgba(233,238,255,0.74)", maxWidth: 430 },
  heroList: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 14 },
  heroItem: { display: "flex", gap: 12, alignItems: "flex-start" },
  heroNum: {
    fontFamily: sansFont, fontSize: 11, fontWeight: 800, color: "#cfd8ff", width: 24, height: 24, borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
    background: "rgba(255,255,255,0.14)", border: "1px solid rgba(255,255,255,0.3)",
  },
  heroItemTitle: { fontFamily: sansFont, fontSize: 13.5, fontWeight: 700, color: "#fff", marginBottom: 2 },
  heroItemText: { fontFamily: sansFont, fontSize: 12.5, color: "rgba(233,238,255,0.66)", lineHeight: 1.5 },
  heroChips: { display: "flex", gap: 8, flexWrap: "wrap" },
  heroChip: {
    fontFamily: sansFont, fontSize: 12, fontWeight: 600, color: "rgba(255,255,255,0.84)",
    padding: "6px 12px", borderRadius: 999, display: "flex", alignItems: "center", gap: 7,
    background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.22)",
    backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)",
  },
  chipDotLost: { width: 7, height: 7, borderRadius: "50%", background: COLORS.rust, boxShadow: "0 0 10px rgba(255,156,134,0.9)" },
  chipDotFound: { width: 7, height: 7, borderRadius: "50%", background: COLORS.mustard, boxShadow: "0 0 10px rgba(255,212,121,0.9)" },
  chipDotFree: { width: 7, height: 7, borderRadius: "50%", background: "#4ade80", boxShadow: "0 0 10px rgba(74,222,128,0.9)" },
  heroProof: { margin: 0, fontFamily: sansFont, fontSize: 12.5, fontWeight: 600, letterSpacing: "0.01em", color: "rgba(233,238,255,0.72)", maxWidth: 430 },

  authCard: { ...glass("rgba(255,255,255,0.12)", 24), borderRadius: 24, padding: 26, width: "100%", maxWidth: 460, boxSizing: "border-box" },
  segSwitch: {
    display: "flex", gap: 4, padding: 4, marginBottom: 16, borderRadius: 13,
    background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.18)",
  },
  segBtn: {
    fontFamily: sansFont, flex: 1, padding: "8px 12px", borderRadius: 10, border: "1px solid transparent",
    background: "transparent", fontSize: 13.5, fontWeight: 600, color: "rgba(255,255,255,0.7)",
  },
  segBtnActive: { background: "rgba(255,255,255,0.9)", color: ON_LIGHT, boxShadow: "0 4px 14px rgba(6,9,32,0.28)" },
  fieldHint: { display: "block", marginTop: 4, fontFamily: sansFont, fontSize: 11, color: "rgba(233,238,255,0.55)" },
  switchLine: { fontFamily: sansFont, fontSize: 12.5, color: COLORS.inkSoft, margin: "12px 0 0", textAlign: "center" },
  switchLink: { fontFamily: sansFont, background: "none", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: "#c9d4ff", textDecoration: "underline", textUnderlineOffset: 2 },
  authTitle: { fontSize: 28, margin: "2px 0 8px", color: "#fff", fontWeight: 700, letterSpacing: "-0.02em", textShadow: "0 2px 20px rgba(130,100,255,0.45)" },
  authSub: { fontFamily: sansFont, fontSize: 13.5, color: COLORS.inkSoft, marginBottom: 16, lineHeight: 1.45 },
  authNote: { fontFamily: sansFont, fontSize: 11.5, color: "rgba(233,238,255,0.6)", marginTop: 10, lineHeight: 1.45 },
  optionalTag: { fontWeight: 400, opacity: 0.7, fontSize: 12 },
  submitBtnWide: {
    fontFamily: sansFont, width: "100%", background: "rgba(255,255,255,0.92)", color: ON_LIGHT,
    border: "1px solid rgba(255,255,255,0.75)", borderRadius: 12, padding: "11px 16px",
    fontSize: 15, fontWeight: 700, marginTop: 4, boxShadow: "0 10px 26px rgba(6,9,32,0.35)",
    backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
  },

  header: { padding: "26px 20px 16px" },
  headerInner: { maxWidth: 1080, margin: "0 auto", display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap" },
  headerRight: { display: "flex", alignItems: "center", gap: 12 },
  kicker: { fontFamily: sansFont, fontSize: 13, letterSpacing: "0.04em", color: "rgba(255,255,255,0.72)", fontWeight: 600, marginBottom: 3, textTransform: "uppercase" },
  title: { fontSize: 38, margin: 0, fontWeight: 700, color: "#fff", letterSpacing: "-0.02em", textShadow: "0 3px 24px rgba(130,100,255,0.5)" },
  bellBtn: { ...glass("rgba(255,255,255,0.14)", 14), position: "relative", borderRadius: 12, padding: "8px 12px", fontSize: 16, color: "#fff" },
  bellBadge: { position: "absolute", top: -7, right: -7, background: "#ff7a67", color: "#2b0d08", borderRadius: 999, fontSize: 10, fontFamily: sansFont, fontWeight: 800, padding: "1px 6px", boxShadow: "0 2px 8px rgba(255,122,103,0.5)" },
  userChip: { display: "flex", flexDirection: "column", alignItems: "flex-end", fontFamily: sansFont, lineHeight: 1.2 },
  userName: { fontSize: 13.5, fontWeight: 700, color: "#fff" },
  userRole: { fontSize: 11, color: COLORS.inkSoft, textTransform: "capitalize" },
  logoutBtn: { fontFamily: sansFont, background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.28)", borderRadius: 12, padding: "8px 14px", fontSize: 13, color: COLORS.inkSoft, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" },

  navWrap: { padding: "0 20px" },
  navInner: { maxWidth: 1080, margin: "0 auto", display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 },
  tabBtn: {
    fontFamily: sansFont, background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.24)",
    borderRadius: 999, padding: "8px 16px", fontSize: 14, fontWeight: 600, color: "rgba(255,255,255,0.82)",
    backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)",
  },
  tabBtnActive: { background: "rgba(255,255,255,0.92)", color: ON_LIGHT, borderColor: "rgba(255,255,255,0.95)", boxShadow: "0 6px 20px rgba(6,9,32,0.32), inset 0 1px 0 rgba(255,255,255,0.8)" },

  subTabs: { display: "flex", gap: 8, marginBottom: 16 },
  subTabBtn: {
    fontFamily: sansFont, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.22)",
    borderRadius: 10, padding: "8px 16px", fontSize: 13.5, fontWeight: 600, color: COLORS.inkSoft,
    backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)",
  },
  subTabBtnActive: { background: "rgba(255,255,255,0.20)", borderColor: "rgba(255,255,255,0.55)", color: "#fff", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35)" },

  toast: {
    maxWidth: 1080, margin: "0 auto 14px", background: "rgba(92,226,164,0.16)", color: "#d3ffe9",
    border: "1px solid rgba(126,240,194,0.45)", fontFamily: sansFont, fontSize: 13.5,
    padding: "11px 16px", borderRadius: 12, animation: "slideIn 0.2s ease",
    backdropFilter: "blur(18px) saturate(160%)", WebkitBackdropFilter: "blur(18px) saturate(160%)",
    boxShadow: "0 8px 28px rgba(6,9,32,0.3), inset 0 1px 0 rgba(255,255,255,0.25)",
  },

  main: { maxWidth: 1080, margin: "0 auto", padding: "0 20px" },
  sectionTitle: { fontSize: 22, color: "#fff", margin: "0 0 14px", letterSpacing: "-0.01em" },

  filterRow: { display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" },
  search: {
    fontFamily: sansFont, flex: "1 1 240px", padding: "11px 14px", borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.28)", background: "rgba(255,255,255,0.10)",
    fontSize: 14.5, color: "#fff",
  },
  select: {
    fontFamily: sansFont, padding: "11px 14px", borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.28)", background: "rgba(255,255,255,0.10)",
    fontSize: 14.5, color: "#fff",
  },

  emptyState: { fontFamily: sansFont, textAlign: "center", padding: "50px 20px", color: "rgba(255,255,255,0.7)", fontSize: 15 },
  emptyStateSmall: { fontFamily: sansFont, textAlign: "center", padding: "30px 10px", color: "rgba(255,255,255,0.68)", fontSize: 13.5 },

  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 22, animation: "popIn 0.25s ease" },

  card: { ...glass(), borderRadius: 18, padding: "18px 18px 16px", overflow: "hidden" },
  cardWithImage: { padding: 0 },
  cardBody: { padding: "16px 18px 16px" },
  cardImageWrap: { width: "100%", aspectRatio: "4 / 3", maxHeight: 220, background: "rgba(255,255,255,0.06)", overflow: "hidden", borderBottom: "1px solid rgba(255,255,255,0.10)" },
  cardImage: { width: "100%", height: "100%", objectFit: "cover", display: "block" },
  claimCard: { ...glass(), borderRadius: 16, padding: "18px 18px 16px", borderTop: "3px solid rgba(255,255,255,0.32)" },
  claimThumbWrap: { marginBottom: 10, borderRadius: 10, overflow: "hidden" },
  claimThumb: { width: "100%", maxHeight: 140, objectFit: "cover", display: "block" },
  fileInput: { display: "block", width: "100%", marginTop: 6, fontFamily: sansFont, fontSize: 13.5, color: COLORS.inkSoft },
  imageHint: { fontFamily: sansFont, fontSize: 12.5, color: COLORS.inkSoft, marginBottom: 10 },
  imagePreviewWrap: { marginBottom: 14 },
  imagePreview: { width: "100%", maxHeight: 220, objectFit: "cover", borderRadius: 12, display: "block", marginBottom: 8, border: "1px solid rgba(255,255,255,0.25)" },
  removeImageBtn: { fontFamily: sansFont, background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.3)", borderRadius: 8, padding: "6px 12px", fontSize: 12.5, color: COLORS.inkSoft },
  cardTop: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, fontFamily: sansFont },
  tag: { fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.16)" },
  cardTime: { fontSize: 12, color: COLORS.inkSoft, fontFamily: sansFont },
  cardTitle: { margin: "0 0 6px", fontSize: 18, color: "#fff" },
  cardDesc: { margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, color: COLORS.inkSoft, fontFamily: sansFont },
  cardMeta: { fontFamily: sansFont, borderTop: "1px dashed rgba(255,255,255,0.22)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 5, marginBottom: 12 },
  metaRow: { display: "flex", justifyContent: "space-between", fontSize: 13, color: COLORS.ink, gap: 10 },
  metaLabel: { color: "rgba(255,255,255,0.6)", fontWeight: 600 },
  pendingNote: { fontFamily: sansFont, fontSize: 12, color: COLORS.rust, fontWeight: 700, marginBottom: 10 },
  cardActions: { display: "flex", gap: 8, flexWrap: "wrap" },
  resolveBtn: {
    fontFamily: sansFont, flex: 1, background: COLORS.sage, color: "#0d2a1f", border: "1px solid rgba(255,255,255,0.4)",
    borderRadius: 9, padding: "9px 10px", fontSize: 13, fontWeight: 700, boxShadow: "0 6px 18px rgba(6,9,32,0.22)",
  },
  deleteBtn: { fontFamily: sansFont, background: "rgba(255,255,255,0.08)", color: COLORS.inkSoft, border: "1px solid rgba(255,255,255,0.28)", borderRadius: 9, padding: "9px 10px", fontSize: 13 },
  resolvedNote: { fontFamily: sansFont, fontSize: 13, fontWeight: 600, color: COLORS.sage },
  mineTag: { fontFamily: sansFont, fontSize: 12.5, color: COLORS.inkSoft, fontStyle: "italic" },
  claimProofPhoto: { display: "block", width: "100%", maxHeight: 210, objectFit: "cover", borderRadius: 10, border: "1px solid rgba(255,255,255,0.28)", marginBottom: 6 },
  proofLink: { display: "block", marginBottom: 10, fontFamily: sansFont, fontSize: 12, fontWeight: 700, color: COLORS.sage, textDecoration: "none" },
  claimProofLink: { display: "inline-block", marginTop: 4, fontFamily: sansFont, fontSize: 12, fontWeight: 700, color: COLORS.sage, textDecoration: "none" },
  removePhotoBtn: { fontFamily: sansFont, background: "transparent", border: "1px solid rgba(255,255,255,0.3)", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 600, color: COLORS.inkSoft, flexShrink: 0, cursor: "pointer" },
  proofBox: { fontFamily: sansFont, fontSize: 13.5, fontStyle: "italic", color: COLORS.ink, background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.20)", borderRadius: 10, padding: "10px 12px", marginBottom: 12 },

  sectionSub: { fontFamily: sansFont, fontSize: 13, lineHeight: 1.55, color: COLORS.inkSoft, margin: "0 0 20px", maxWidth: 720 },
  reviewBar: { display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap", background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.16)", borderRadius: 14, padding: "12px 18px", marginBottom: 18 },
  reviewMetric: { display: "flex", alignItems: "baseline", gap: 8 },
  reviewMetricLabel: { fontFamily: sansFont, fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "rgba(233,238,255,0.55)" },
  reviewMetricValue: { fontSize: 18, fontWeight: 700, color: "#fff", letterSpacing: "-0.01em" },
  reviewDivider: { width: 1, height: 24, background: "rgba(255,255,255,0.16)" },
  toolbar: { display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 18 },
  toolbarSearch: { flex: "1 1 280px", maxWidth: 440, fontFamily: sansFont, fontSize: 14, padding: "10px 14px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.24)", background: "rgba(255,255,255,0.10)", color: "#fff", boxSizing: "border-box" },
  toolbarRight: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" },
  resultCount: { fontFamily: sansFont, fontSize: 12, color: "rgba(233,238,255,0.55)", whiteSpace: "nowrap" },
  segmented: { display: "flex", padding: 3, borderRadius: 10, background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.16)" },
  segmentedBtn: { fontFamily: sansFont, fontSize: 12.5, fontWeight: 600, color: "rgba(233,238,255,0.68)", background: "transparent", border: "none", borderRadius: 8, padding: "7px 12px", cursor: "pointer" },
  segmentedBtnActive: { background: "rgba(255,255,255,0.92)", color: "#151a3a", boxShadow: "0 1px 4px rgba(6,9,32,0.28)" },
  sectionHead: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", margin: "30px 0 12px" },
  queueTag: { fontFamily: sansFont, fontSize: 10.5, fontWeight: 800, letterSpacing: "0.09em", textTransform: "uppercase", color: COLORS.mustard },
  waitTag: { fontFamily: sansFont, fontSize: 11.5, fontWeight: 600, color: "rgba(233,238,255,0.55)" },
  waitTagAged: { color: "#ffb3a4" },
  cardIdentity: { display: "flex", gap: 12, alignItems: "flex-start", marginBottom: 12 },
  cardImageSm: { width: 64, height: 64, borderRadius: 10, objectFit: "cover", border: "1px solid rgba(255,255,255,0.24)", flexShrink: 0 },
  cardImageFallback: { width: 64, height: 64, borderRadius: 10, border: "1px dashed rgba(255,255,255,0.22)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: sansFont, fontSize: 10, lineHeight: 1.3, textAlign: "center", color: "rgba(233,238,255,0.45)", flexShrink: 0 },
  cardMetaLine: { fontFamily: sansFont, fontSize: 12, color: "rgba(233,238,255,0.6)", marginTop: 2 },
  proofPanel: { border: "1px solid rgba(255,255,255,0.16)", borderRadius: 12, background: "rgba(255,255,255,0.05)", padding: "12px 14px", marginBottom: 14 },
  proofPanelHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 },
  proofPanelTitle: { fontFamily: sansFont, fontSize: 10.5, fontWeight: 800, letterSpacing: "0.09em", textTransform: "uppercase", color: "rgba(233,238,255,0.55)" },
  proofPanelBadge: { fontFamily: sansFont, fontSize: 10.5, fontWeight: 700, color: "rgba(233,238,255,0.5)", whiteSpace: "nowrap" },
  proofText: { margin: 0, fontFamily: sansFont, fontSize: 13.5, lineHeight: 1.5, color: COLORS.ink },
  cardFooter: { display: "flex", gap: 8, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.14)" },
  decidedTable: { border: "1px solid rgba(255,255,255,0.16)", borderRadius: 14, overflow: "hidden" },
  decidedHeadRow: { display: "grid", gridTemplateColumns: "minmax(0, 1.7fr) minmax(0, 1fr) 90px", gap: 12, padding: "9px 16px", background: "rgba(255,255,255,0.07)", borderBottom: "1px solid rgba(255,255,255,0.14)", fontFamily: sansFont, fontSize: 10.5, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "rgba(233,238,255,0.5)" },
  decidedRow: { display: "grid", gridTemplateColumns: "minmax(0, 1.7fr) minmax(0, 1fr) 90px", gap: 12, alignItems: "center", padding: "12px 16px", borderTop: "1px solid rgba(255,255,255,0.08)" },
  decidedMeta: { fontFamily: sansFont, fontSize: 12, color: "rgba(233,238,255,0.58)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  accountsIntro: { fontFamily: sansFont, fontSize: 13, lineHeight: 1.55, color: "rgba(233,238,255,0.68)", margin: "0 0 18px", maxWidth: 620 },
  accountsTitle: { fontFamily: serifFont, fontSize: 17, color: "#fff", margin: "0 0 14px" },
  accountsList: { border: "1px solid rgba(255,255,255,0.16)", borderRadius: 14, overflow: "hidden" },
  accountRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "12px 16px", borderTop: "1px solid rgba(255,255,255,0.08)" },
  accountRowMeta: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  accountStat: { padding: "12px 16px", borderRadius: 12, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.16)" },
  accountStatValue: { fontFamily: serifFont, fontSize: 24, fontWeight: 700, lineHeight: 1.1 },
  accountStatLabel: { fontFamily: sansFont, fontSize: 11.5, fontWeight: 600, color: "rgba(233,238,255,0.62)", marginTop: 3, letterSpacing: "0.02em" },
  accountCard: { padding: "14px 16px", borderTop: "1px solid rgba(255,255,255,0.08)" },
  accountTop: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  accountSelfTag: { marginLeft: 6, fontFamily: sansFont, fontSize: 10, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: "rgba(233,238,255,0.55)" },
  accountFooter: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginTop: 10 },
  accountMetaFootnote: { fontFamily: sansFont, fontSize: 11.5, color: "rgba(233,238,255,0.45)" },
  accountActions: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  accountEditor: { marginTop: 12, paddingTop: 12, borderTop: "1px dashed rgba(255,255,255,0.16)" },
  accountEditorActions: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 12 },
  inlineLabel: { display: "block", fontFamily: sansFont, fontSize: 12, fontWeight: 600, color: "rgba(255,255,255,0.78)" },
  miniBtn: { fontFamily: sansFont, background: "rgba(255,255,255,0.9)", color: ON_LIGHT, border: "1px solid rgba(255,255,255,0.7)", borderRadius: 9, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" },
  miniBtnGhost: { fontFamily: sansFont, background: "rgba(255,255,255,0.08)", color: "rgba(233,238,255,0.86)", border: "1px solid rgba(255,255,255,0.22)", borderRadius: 9, padding: "7px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" },
  miniBtnDanger: { fontFamily: sansFont, background: "#d95f45", color: "#fff", border: "1px solid rgba(255,255,255,0.28)", borderRadius: 9, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" },
  miniBtnDangerGhost: { fontFamily: sansFont, background: "transparent", color: "#ffb3a4", border: "1px solid rgba(255,140,120,0.45)", borderRadius: 9, padding: "7px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" },
  historyTable: { border: "1px solid rgba(255,255,255,0.16)", borderRadius: 14, overflow: "hidden" },
  historyHeadRow: { display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1.1fr) 110px 92px", gap: 12, padding: "9px 16px", background: "rgba(255,255,255,0.07)", borderBottom: "1px solid rgba(255,255,255,0.14)", fontFamily: sansFont, fontSize: 10.5, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "rgba(233,238,255,0.5)" },
  historyRow: { display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1.1fr) 110px 92px", gap: 12, alignItems: "center", padding: "11px 16px", borderTop: "1px solid rgba(255,255,255,0.08)" },
  historyClaimant: { display: "flex", alignItems: "center", gap: 9, minWidth: 0 },
  historyAvatar: { width: 28, height: 28, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.16)", border: "1px solid rgba(255,255,255,0.3)", fontFamily: sansFont, fontSize: 10.5, fontWeight: 800, color: "#fff", flexShrink: 0 },
  historyClaimantName: { fontFamily: sansFont, fontSize: 12.5, fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  resultRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 },
  clearFiltersBtn: { fontFamily: sansFont, fontSize: 12, fontWeight: 700, color: "rgba(233,238,255,0.72)", background: "transparent", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline" },
  confirmRemove: { display: "flex", flexDirection: "column", gap: 10, padding: "12px 12px 10px", border: "1px solid rgba(255,140,120,0.45)", borderRadius: 10, background: "rgba(255,124,97,0.10)", width: "100%", boxSizing: "border-box" },
  confirmText: { fontFamily: sansFont, fontSize: 12.5, lineHeight: 1.45, color: "#ffd9d0" },
  confirmActions: { display: "flex", gap: 8 },
  dangerBtn: { fontFamily: sansFont, flex: 1, background: "#d95f45", color: "#fff", border: "1px solid rgba(255,255,255,0.28)", borderRadius: 8, padding: "8px 10px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" },
  keepBtn: { fontFamily: sansFont, background: "transparent", color: "rgba(233,238,255,0.8)", border: "1px solid rgba(255,255,255,0.28)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" },
  claimantRow: { display: "flex", alignItems: "center", gap: 10, margin: "4px 0 14px", padding: "10px 12px", borderRadius: 12, background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.16)" },
  avatar: { width: 34, height: 34, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.20)", border: "1px solid rgba(255,255,255,0.34)", fontFamily: sansFont, fontSize: 12.5, fontWeight: 800, color: "#fff", flexShrink: 0 },
  claimantName: { fontFamily: sansFont, fontSize: 13.5, fontWeight: 700, color: "#fff" },
  claimantMeta: { fontFamily: sansFont, fontSize: 11.5, color: COLORS.inkSoft, marginTop: 1, wordBreak: "break-word" },
  contactLink: { color: COLORS.sage, fontWeight: 700, textDecoration: "none" },
  proofThumbBtn: { display: "block", width: "100%", padding: 0, margin: "10px 0 0", border: "none", background: "none", cursor: "zoom-in", textAlign: "left" },
  proofHint: { display: "block", marginTop: 6, fontFamily: sansFont, fontSize: 10.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "rgba(233,238,255,0.5)", fontWeight: 700 },
  lightbox: { maxWidth: 760, width: "100%", fontFamily: sansFont },
  lightboxImg: { display: "block", width: "100%", maxHeight: "78vh", objectFit: "contain", borderRadius: 14, border: "1px solid rgba(255,255,255,0.4)", background: "rgba(6,9,32,0.55)" },
  claimList: { display: "flex", flexDirection: "column", gap: 10 },
  claimRow: { ...glass("rgba(255,255,255,0.09)", 14), borderRadius: 14, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: sansFont },
  claimItemTitle: { fontSize: 14.5, fontWeight: 700, color: "#fff" },
  claimMsg: { fontSize: 13, color: COLORS.inkSoft, marginTop: 2 },
  statusTag: { fontSize: 12, fontWeight: 700, padding: "4px 12px", borderRadius: 999, textTransform: "capitalize", border: "1px solid rgba(255,255,255,0.18)" },

  statGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 16 },
  statCard: { ...glass("rgba(255,255,255,0.11)", 20), borderRadius: 18, padding: "20px 18px" },
  statValue: { fontSize: 32, fontWeight: 700 },
  statLabel: { fontFamily: sansFont, fontSize: 13, color: COLORS.inkSoft, marginTop: 4 },

  formCard: { ...glass("rgba(255,255,255,0.12)", 22), borderRadius: 20, padding: 26, maxWidth: 520 },

  postCard: { ...glass("rgba(255,255,255,0.10)", 20), borderRadius: 24, padding: 28, maxWidth: 1000, boxSizing: "border-box" },
  postHeader: { marginBottom: 22 },
  postTitle: { margin: "2px 0 6px", fontSize: 26, color: "#fff", letterSpacing: "-0.01em" },
  postSub: { margin: 0, fontFamily: sansFont, fontSize: 13.5, lineHeight: 1.55, color: COLORS.inkSoft, maxWidth: 640 },
  groupLabel: { fontFamily: sansFont, fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "rgba(255,255,255,0.62)", marginBottom: 8 },
  typeCards: { display: "flex", gap: 10, marginBottom: 18, flexWrap: "wrap" },
  typeCard: {
    flex: "1 1 200px", display: "flex", alignItems: "flex-start", gap: 10, textAlign: "left",
    padding: "12px 14px", borderRadius: 14, border: "1px solid rgba(255,255,255,0.22)",
    background: "rgba(255,255,255,0.06)", color: COLORS.ink,
  },
  typeCardActiveLost: { background: COLORS.rustTint, borderColor: COLORS.rust, boxShadow: "0 8px 24px rgba(255,124,97,0.18)" },
  typeCardActiveFound: { background: COLORS.mustardTint, borderColor: COLORS.mustard, boxShadow: "0 8px 24px rgba(255,206,102,0.18)" },
  typeDot: { width: 12, height: 12, borderRadius: "50%", border: "2px solid", marginTop: 3, flexShrink: 0, boxSizing: "border-box" },
  typeCardTitle: { display: "block", fontFamily: sansFont, fontSize: 13.5, fontWeight: 700, color: "#fff" },
  typeCardHint: { display: "block", fontFamily: sansFont, fontSize: 11.5, color: COLORS.inkSoft, marginTop: 2 },
  requiredMark: { color: COLORS.rust, fontWeight: 700 },
  inputInvalid: { borderColor: "rgba(255,140,120,0.95)", background: "rgba(255,124,97,0.10)" },
  fieldError: { display: "block", marginTop: 5, fontFamily: sansFont, fontSize: 11.5, fontWeight: 600, color: "#ffb3a4" },
  counter: { display: "block", textAlign: "right", marginTop: 4, fontFamily: sansFont, fontSize: 11, color: "rgba(233,238,255,0.45)" },
  dropzone: {
    display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4,
    padding: "18px 16px", borderRadius: 14, border: "1px dashed rgba(255,255,255,0.32)",
    background: "rgba(255,255,255,0.05)", cursor: "pointer", textAlign: "center",
    transition: "background 0.15s ease, border-color 0.15s ease",
  },
  dropzoneActive: { background: "rgba(255,255,255,0.14)", borderColor: "rgba(255,255,255,0.7)" },
  dropIcon: { fontSize: 20, lineHeight: 1 },
  dropText: { fontFamily: sansFont, fontSize: 13, fontWeight: 600, color: "#fff" },
  dropHint: { fontFamily: sansFont, fontSize: 11.5, color: COLORS.inkSoft },
  thumbRow: { display: "flex", alignItems: "center", gap: 12, marginTop: 10, padding: 10, borderRadius: 12, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.18)" },
  thumb: { width: 56, height: 56, objectFit: "cover", borderRadius: 8, display: "block", flexShrink: 0 },
  thumbTitle: { fontFamily: sansFont, fontSize: 12.5, fontWeight: 700, color: "#fff" },
  thumbHint: { fontFamily: sansFont, fontSize: 11, color: COLORS.inkSoft, marginTop: 2 },
  blurBadge: {
    marginLeft: 8, fontFamily: sansFont, fontSize: 10, fontWeight: 800, letterSpacing: "0.06em",
    textTransform: "uppercase", color: "#0d2a1f", background: COLORS.sage,
    borderRadius: 999, padding: "2px 8px", verticalAlign: "middle",
  },
  blurToggle: {
    display: "flex", alignItems: "flex-start", gap: 10, marginTop: 10, padding: "10px 12px",
    borderRadius: 12, background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.2)",
    fontFamily: sansFont, cursor: "pointer",
  },
  blurCheckbox: { width: 16, height: 16, marginTop: 2, flexShrink: 0, accentColor: COLORS.sage, cursor: "pointer" },
  blurTitle: { display: "block", fontSize: 12.5, fontWeight: 700, color: "#fff" },
  blurHint: { display: "block", fontSize: 11, lineHeight: 1.45, color: COLORS.inkSoft, marginTop: 2 },
  previewCol: { position: "sticky", top: 24, minWidth: 0 },
  previewNote: { margin: "10px 0 0", fontFamily: sansFont, fontSize: 11.5, lineHeight: 1.5, color: "rgba(233,238,255,0.55)", textAlign: "center" },
  formActions: { display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 22, paddingTop: 18, borderTop: "1px dashed rgba(255,255,255,0.2)" },
  postSubmit: {
    fontFamily: sansFont, background: "rgba(255,255,255,0.92)", border: "1px solid rgba(255,255,255,0.75)",
    borderRadius: 12, padding: "11px 22px", fontSize: 14.5, fontWeight: 700, color: ON_LIGHT,
    boxShadow: "0 10px 26px rgba(6,9,32,0.35)",
  },
  typeSwitch: { display: "flex", gap: 8, marginBottom: 16 },
  typeBtn: { fontFamily: sansFont, flex: 1, padding: "10px 8px", borderRadius: 12, border: "1px solid rgba(255,255,255,0.24)", background: "rgba(255,255,255,0.07)", fontSize: 14, fontWeight: 600, color: COLORS.inkSoft },
  typeBtnActiveLost: { background: COLORS.rustTint, borderColor: COLORS.rust, color: COLORS.rust },
  typeBtnActiveFound: { background: COLORS.mustardTint, borderColor: COLORS.mustard, color: COLORS.mustard },
  label: { display: "block", fontFamily: sansFont, fontSize: 13, fontWeight: 600, color: "rgba(255,255,255,0.82)", marginBottom: 10 },
  input: {
    display: "block", width: "100%", marginTop: 5, padding: "9px 12px", borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.28)", fontSize: 14.5, fontFamily: sansFont,
    color: "#fff", background: "rgba(255,255,255,0.10)", boxSizing: "border-box",
  },
  formRow: { display: "flex", gap: 12 },
  formError: { fontFamily: sansFont, fontSize: 13, color: "#ffb3a4", marginBottom: 10 },

  overlay: { position: "fixed", inset: 0, background: "rgba(9,11,30,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 50, backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" },
  modal: { ...glass("rgba(32,36,82,0.62)", 26), borderRadius: 20, padding: 24, width: "100%", maxWidth: 460, maxHeight: "88vh", overflowY: "auto", fontFamily: sansFont, boxSizing: "border-box" },
  modalHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  modalTitle: { margin: 0, fontSize: 19, fontFamily: serifFont, color: "#fff" },
  modalHint: { fontSize: 13, color: COLORS.inkSoft, marginBottom: 14, lineHeight: 1.5 },
  closeBtn: { background: "none", border: "none", fontSize: 24, lineHeight: 1, color: COLORS.inkSoft },
  modalActions: { display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 8 },
  cancelBtn: { fontFamily: sansFont, background: "transparent", border: "1px solid rgba(255,255,255,0.3)", borderRadius: 10, padding: "9px 16px", fontSize: 14, fontWeight: 600, color: COLORS.inkSoft },
  submitBtn: { fontFamily: sansFont, background: "rgba(255,255,255,0.92)", border: "1px solid rgba(255,255,255,0.7)", borderRadius: 10, padding: "9px 18px", fontSize: 14, fontWeight: 700, color: ON_LIGHT },

  notifOverlay: { position: "fixed", inset: 0, zIndex: 40 },
  notifPanel: {
    ...glass("rgba(255,255,255,0.14)", 24), position: "absolute", top: 78, right: 20,
    borderRadius: 18, padding: 16, width: 320, maxHeight: "70vh", overflowY: "auto",
    fontFamily: sansFont, animation: "slideIn 0.18s ease",
  },
  notifHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  notifTitle: { margin: 0, fontSize: 16, color: "#fff" },
  linkBtn: { background: "none", border: "none", fontSize: 12.5, color: COLORS.sage, fontWeight: 700 },
  notifList: { display: "flex", flexDirection: "column", gap: 8 },
  notifItem: { background: "rgba(255,255,255,0.09)", border: "1px solid rgba(255,255,255,0.16)", borderRadius: 12, padding: "10px 12px", cursor: "pointer" },
  notifItemTitle: { fontSize: 13.5, fontWeight: 700, color: "#fff", display: "flex", alignItems: "center", gap: 6 },
  notifItemBody: { fontSize: 12.5, color: COLORS.inkSoft, marginTop: 3, lineHeight: 1.4 },
  notifItemTime: { fontSize: 11, color: COLORS.inkSoft, opacity: 0.7, marginTop: 4 },
  dot: { width: 6, height: 6, borderRadius: "50%", background: "#ff7a67", display: "inline-block", boxShadow: "0 0 8px rgba(255,122,103,0.8)" },
  closePanelBtn: { fontFamily: sansFont, width: "100%", marginTop: 12, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.28)", borderRadius: 10, padding: "8px", fontSize: 13, color: COLORS.inkSoft },

  footer: { maxWidth: 1080, margin: "24px auto 0", padding: "0 20px", textAlign: "center", fontFamily: sansFont, fontSize: 12.5, color: "rgba(255,255,255,0.55)" },
};
applyTheme(styles);
