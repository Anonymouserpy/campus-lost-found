// Visual overrides only. The page background is not changed.
import "./theme.css";

const font = "'Segoe UI Variable Display','Segoe UI',system-ui,-apple-system,sans-serif";
const line = "1px solid rgba(150,180,255,0.22)";
const accent = "linear-gradient(135deg,#8b5cf6 0%,#2563eb 55%,#0e7490 100%)";
const panel = {
  background: "rgba(14,18,48,0.55)",
  border: line,
  boxShadow: "0 18px 50px rgba(4,7,26,0.45), inset 0 1px 0 rgba(255,255,255,0.10)",
};
const primary = {
  background: accent, color: "#fff", border: "1px solid rgba(190,215,255,0.45)",
  boxShadow: "0 8px 24px rgba(80,90,246,0.40)",
};
const pill = { background: "transparent", border: "1px solid transparent", borderRadius: 10 };
const active = { ...primary, borderColor: "rgba(190,215,255,0.55)" };
const field = {
  background: "rgba(8,12,36,0.50)", border: line, borderRadius: 12, padding: "11px 14px",
};
const heading = { fontFamily: font, letterSpacing: "-0.02em" };

const overrides = {
  page: { fontFamily: font },

  // login
  authCard: { ...panel, borderRadius: 22, padding: 28 },
  heroTitle: heading,
  authTitle: heading,
  heroNum: {
    borderRadius: 8, color: "#a5f3fc", background: "rgba(34,211,238,0.10)",
    border: "1px solid rgba(103,232,249,0.45)", boxShadow: "0 0 14px rgba(34,211,238,0.25)",
  },
  segSwitch: { background: "rgba(8,12,36,0.50)", border: line },
  segBtnActive: active,
  input: field,
  submitBtnWide: primary,
  switchLink: { color: "#a5f3fc" },

  // header and navigation
  header: { padding: "18px 20px 14px" },
  headerInner: { ...panel, borderRadius: 18, padding: "14px 20px", alignItems: "center", boxSizing: "border-box" },
  title: { ...heading, fontSize: 30 },
  bellBtn: { ...panel, display: "flex", alignItems: "center", padding: "9px 11px" },
  logoutBtn: { border: line },
  navInner: { ...panel, borderRadius: 14, padding: 6, gap: 4, boxSizing: "border-box" },
  tabBtn: pill,
  tabBtnActive: active,

  // shared
  sectionTitle: heading,
  postTitle: heading,
  modalTitle: heading,
  accountsTitle: heading,
  accountStatValue: heading,
  search: field,
  select: field,
  toolbarSearch: field,
  submitBtn: primary,
  postSubmit: primary,
  miniBtn: primary,
};

// layout step: full width and glass panels
const glassCard = {
  background: "rgba(255,255,255,0.09)", borderRadius: 18,
  backdropFilter: "blur(20px) saturate(160%)", WebkitBackdropFilter: "blur(20px) saturate(160%)",
};
Object.assign(overrides, {
  main: { maxWidth: "none", width: "100%", boxSizing: "border-box" },
  headerInner: { ...overrides.headerInner, maxWidth: "none" },
  navInner: { ...overrides.navInner, maxWidth: "none" },
  toast: { maxWidth: "none" },
  postCard: { maxWidth: "none" },
  card: glassCard,
  statCard: glassCard,
  claimCard: glassCard,
  claimRow: glassCard,
  resolveBtn: { ...primary, borderRadius: 12, minHeight: 40 },
  deleteBtn: {
    background: "rgba(190,50,60,0.45)", border: "1px solid rgba(255,160,150,0.6)",
    color: "#fff", borderRadius: 12, minHeight: 40, padding: "9px 16px",
  },
  statusTag: { background: "rgba(10,14,40,0.55)" },
});

// remaining pages, popups and states
const soft = { background: "rgba(10,14,44,0.42)", border: line, borderRadius: 16 };
const ghost = {
  background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.28)",
  color: "#fff", borderRadius: 12,
};
const danger = { background: "rgba(190,50,60,0.75)", borderRadius: 12 };
const popup = { ...panel, background: "rgba(22,27,66,0.82)", borderRadius: 20 };
Object.assign(overrides, {
  modal: popup,
  notifPanel: { ...popup, top: 96, width: 340 },
  notifItem: soft,
  lightboxImg: { border: line, borderRadius: 18 },
  emptyState: { ...soft, border: "1px dashed rgba(160,190,255,0.35)" },
  dropzone: { ...soft, border: "1px dashed rgba(103,232,249,0.50)" },
  reviewBar: soft, toolbar: { ...soft, padding: 12 }, segmented: soft,
  segmentedBtnActive: active, subTabBtn: ghost, subTabBtnActive: active,
  historyTable: soft, accountsList: soft, accountStat: soft,
  proofPanel: soft, claimantRow: soft, thumbRow: soft, blurToggle: soft,
  cancelBtn: ghost, keepBtn: ghost, miniBtnGhost: ghost, closePanelBtn: ghost, removeImageBtn: ghost,
  removePhotoBtn: ghost,
  dangerBtn: danger, miniBtnDanger: danger,
});

export function applyTheme(styles) {
  Object.entries(overrides).forEach(([key, value]) => {
    styles[key] = { ...styles[key], ...value };
  });
}