import React, { useState, useRef, useEffect, useCallback } from "react";

// ─────────────────────────────────────────────────────────────────────────────
// FIREBASE SETUP
// 1. Go to https://console.firebase.google.com
// 2. Create a project → Add a web app → copy the config below
// 3. Go to Authentication → Sign-in method → Enable Email/Password
// 4. Replace the placeholder values below with your real config
// ─────────────────────────────────────────────────────────────────────────────
const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyCeCJzCCMxZqXHiN8qK_TegFtNkz6uv0WE",
  authDomain:        "snapsell-52574.firebaseapp.com",
  projectId:         "snapsell-52574",
  storageBucket:     "snapsell-52574.firebasestorage.app",
  messagingSenderId: "799000307778",
  appId:             "1:799000307778:web:30492f812f5a42e71da5db",
};

// Firebase Auth via REST API — works in all environments, no SDK needed
const FB_API = "https://identitytoolkit.googleapis.com/v1/accounts";

// ─── Backend (Railway) — handles eBay posting + Stripe payouts ────────────────
// After you deploy the backend, paste your Railway URL here:
const BACKEND_URL = "https://your-railway-url.up.railway.app";

// Posts a listing to your eBay account via the backend
async function postToNetwork(listing) {
  try {
    const res = await fetch(`${BACKEND_URL}/post-listing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title:       listing.title,
        description: listing.description,
        price:       listing.price,
        imageUrl:    listing.img,
      }),
    });
    return await res.json();
  } catch (e) {
    return { success: false, error: e.message };
  }
}
const FB_KEY = FIREBASE_CONFIG.apiKey;

const FB_ERRORS = {
  "EMAIL_NOT_FOUND":           "No account found with this email.",
  "INVALID_PASSWORD":          "Incorrect password.",
  "INVALID_LOGIN_CREDENTIALS": "Incorrect email or password.",
  "EMAIL_EXISTS":              "An account with this email already exists.",
  "WEAK_PASSWORD : Password should be at least 6 characters": "Password must be at least 6 characters.",
  "INVALID_EMAIL":             "Invalid email address.",
  "TOO_MANY_ATTEMPTS_TRY_LATER": "Too many attempts. Try again later.",
};

async function firebaseSignUp(email, password, displayName) {
  const res  = await fetch(`${FB_API}:signUp?key=${FB_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const data = await res.json();
  if (data.error) throw new Error(FB_ERRORS[data.error.message] || data.error.message);
  await fetch(`${FB_API}:update?key=${FB_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: data.idToken, displayName, returnSecureToken: false }),
  });
  return { uid: data.localId, email: data.email, name: displayName, idToken: data.idToken };
}

async function firebaseSignIn(email, password) {
  const res  = await fetch(`${FB_API}:signInWithPassword?key=${FB_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const data = await res.json();
  if (data.error) throw new Error(FB_ERRORS[data.error.message] || data.error.message);
  return { uid: data.localId, email: data.email, name: data.displayName || email.split("@")[0], idToken: data.idToken };
}
// ─── Firestore REST API ───────────────────────────────────────────────────────
// Saves & loads listings per user — works on any device, no SDK needed
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;

async function fsGetListings(uid, idToken) {
  try {
    const res  = await fetch(`${FS_BASE}/users/${uid}/listings?pageSize=100`, {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    const data = await res.json();
    if (!data.documents) return [];
    return data.documents.map(doc => {
      const f = doc.fields || {};
      const get = (k, type="stringValue") => f[k]?.[type] ?? null;
      return {
        id:          doc.name.split("/").pop(),
        mine:        true,
        title:       get("title"),
        description: get("description"),
        price:       parseFloat(get("price","doubleValue") || get("price","integerValue") || 0),
        payout:      parseFloat(get("payout","doubleValue") || get("payout","integerValue") || 0),
        img:         get("img"),
        seller:      get("seller"),
        status:      get("status"),
        daysAgo:     parseInt(get("daysAgo","integerValue") || 0),
        location:    get("location") || "Your Area",
        views:       parseInt(get("views","integerValue") || 0),
        offers:      parseInt(get("offers","integerValue") || 0),
      };
    }).filter(l => l.title);
  } catch { return []; }
}

async function fsSaveListing(uid, idToken, listing) {
  try {
    const body = {
      fields: {
        title:       { stringValue:  listing.title || "" },
        description: { stringValue:  listing.description || "" },
        price:       { doubleValue:  listing.price || 0 },
        payout:      { doubleValue:  listing.payout || 0 },
        img:         { stringValue:  listing.img || "" },
        seller:      { stringValue:  listing.seller || "" },
        status:      { stringValue:  listing.status || "active" },
        daysAgo:     { integerValue: listing.daysAgo || 0 },
        location:    { stringValue:  listing.location || "Your Area" },
        views:       { integerValue: listing.views || 0 },
        offers:      { integerValue: listing.offers || 0 },
      }
    };
    const res = await fetch(`${FS_BASE}/users/${uid}/listings/${listing.id}?updateMask.fieldPaths=title&updateMask.fieldPaths=description&updateMask.fieldPaths=price&updateMask.fieldPaths=payout&updateMask.fieldPaths=img&updateMask.fieldPaths=seller&updateMask.fieldPaths=status&updateMask.fieldPaths=daysAgo&updateMask.fieldPaths=location&updateMask.fieldPaths=views&updateMask.fieldPaths=offers`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body:    JSON.stringify(body),
    });
    return res.ok;
  } catch { return false; }
}

async function fsDeleteListing(uid, idToken, listingId) {
  try {
    await fetch(`${FS_BASE}/users/${uid}/listings/${listingId}`, {
      method:  "DELETE",
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {}
}

async function fsUpdateListingStatus(uid, idToken, listingId, status) {
  try {
    await fetch(`${FS_BASE}/users/${uid}/listings/${listingId}?updateMask.fieldPaths=status`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body:    JSON.stringify({ fields: { status: { stringValue: status } } }),
    });
  } catch {}
}

// ─── Account doc (plan + monthly upload count) ────────────────────────────────
async function fsGetAccount(uid, idToken) {
  try {
    const res  = await fetch(`${FS_BASE}/users/${uid}/account/info`, {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (!res.ok) return { plan:"free", monthlyUploads:0, uploadMonth: getUploadMonth() };
    const data = await res.json();
    const f    = data.fields || {};
    return {
      plan:           f.plan?.stringValue || "free",
      monthlyUploads: parseInt(f.monthlyUploads?.integerValue || 0),
      uploadMonth:    f.uploadMonth?.stringValue || getUploadMonth(),
    };
  } catch { return { plan:"free", monthlyUploads:0, uploadMonth: getUploadMonth() }; }
}

async function fsUpdateAccount(uid, idToken, account) {
  try {
    await fetch(`${FS_BASE}/users/${uid}/account/info?updateMask.fieldPaths=plan&updateMask.fieldPaths=monthlyUploads&updateMask.fieldPaths=uploadMonth`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ fields: {
        plan:           { stringValue:  account.plan },
        monthlyUploads: { integerValue: account.monthlyUploads },
        uploadMonth:    { stringValue:  account.uploadMonth },
      }}),
    });
  } catch {}
}



// ─── Constants ────────────────────────────────────────────────────────────────
// ╔══════════════════════════════════════════════════════════════════╗
// ║  💰  YOUR MONEY DIALS — change these numbers to tune your profit  ║
// ║                                                                    ║
// ║  These are the ONLY numbers you need to touch to adjust pricing.  ║
// ║  Change a number, save, redeploy — the whole app updates.         ║
// ╚══════════════════════════════════════════════════════════════════╝

const PLAN_FREE_CUT      = 0.25;   // ← Your cut on FREE users. 0.25 = 25%. Raise for more profit.
const PLAN_PREMIUM_CUT   = 0.10;   // ← Your cut on PREMIUM users. Lower = better reward for subscribers.
const PREMIUM_PRICE      = 9.99;   // ← Monthly subscription price (your recurring income).
const FREE_UPLOAD_LIMIT  = 7;      // ← How many free listings/month before they must upgrade.

// These two are real-world costs you don't control — leave them unless eBay changes their fee.
const PLATFORM_FEE       = 0.1325; // eBay's fee (~13.25%). This is eBay's, not yours.
const TAX_RATE           = 0.08;   // estimated sales tax buffer (~8%).

// ── Quick profit examples (auto-calculated, just for your reference) ──
// On a seller who wants $100, at the FREE cut above:
//   You list it higher so they still get $100, and YOUR cut is roughly:
//   $100 × (FREE_CUT ÷ (1 − FREE_CUT − PLATFORM_FEE − TAX_RATE))
// Bottom line: raising PLAN_FREE_CUT from 0.20 → 0.25 puts noticeably more in your pocket per sale.

// Given a LIST price, what does the seller pocket? (used for display)
function calcPayout(price, plan="free") {
  const appCut   = plan === "premium" ? PLAN_PREMIUM_CUT : PLAN_FREE_CUT;
  const app      = +(price * appCut).toFixed(2);
  const platform = +(price * PLATFORM_FEE).toFixed(2);
  const tax      = +(price * TAX_RATE).toFixed(2);
  return { listAt: price, youGet: +(price - app - platform - tax).toFixed(2), appCutPct: appCut };
}

// REVERSE: seller says how much THEY want → we work out what to list it at.
// The buyer pays the markup, so the seller actually walks away with their target.
function calcListPrice(wantAmount, plan="free") {
  const appCut    = plan === "premium" ? PLAN_PREMIUM_CUT : PLAN_FREE_CUT;
  // total slice taken off the list price = our cut + platform fee + tax
  const totalSlice = appCut + PLATFORM_FEE + TAX_RATE;
  // listPrice * (1 - totalSlice) = wantAmount  →  listPrice = wantAmount / (1 - totalSlice)
  const listPrice = +(wantAmount / (1 - totalSlice)).toFixed(2);
  return {
    wantAmount,
    listAt: listPrice,
    appCutPct: appCut,
    markup: +(listPrice - wantAmount).toFixed(2),
  };
}

function getUploadMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
}

function toBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload  = () => res(r.result.split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

async function callClaude(base64, mediaType) {
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model:      "claude-sonnet-4-20250514",
        max_tokens: 1000,
        system:     `You are a resale pricing expert. Respond ONLY with raw JSON, no markdown.
If not a clearly sellable physical item, set "sellable":false.
Be realistic — think Facebook Marketplace / eBay used prices.
"condition_question": one blunt yes/no question, max 10 words.
"rough_low" and "rough_high": realistic USD integers.
Format: {"sellable":true,"item_name":"Oak Table","rough_low":40,"rough_high":120,"condition_question":"Does it have major scratches or damage?","unsellable_reason":""}`,
        messages: [{
          role:    "user",
          content: [
            { type:"image", source:{ type:"base64", media_type: mediaType, data: base64 } },
            { type:"text",  text: "Scan this item." }
          ]
        }]
      })
    });
    const data = await res.json();
    const text = data.content?.[0]?.text || "{}";
    return JSON.parse(text.replace(/```json|```/g, "").trim());
  } catch {
    return { sellable: false, unsellable_reason: "Couldn't read the image." };
  }
}

// ─── Seed listings (mock marketplace content) ─────────────────────────────────
const SEED_LISTINGS = [];  // No fake listings — app shows only real user data

// ─── Design tokens ────────────────────────────────────────────────────────────
const C = {
  bg:"#05091A", deep:"#070C1E", card:"#0B1228", card2:"#0F1835",
  glass:"rgba(11,18,40,0.82)", border:"rgba(96,165,250,0.08)", borderB:"rgba(96,165,250,0.2)",
  accent:"#3B82F6", accentB:"#60A5FA", cyan:"#22D3EE",
  text:"#EEF4FF", dim:"#7A9CC8", muted:"#334D72",
  green:"#10B981", red:"#F43F5E", amber:"#F59E0B",
};
const mono = "'JetBrains Mono','Fira Mono',monospace";
const disp = "'Outfit',sans-serif";

// ─── Global styles ────────────────────────────────────────────────────────────
function GFonts() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500&display=swap');
      *{-webkit-tap-highlight-color:transparent;box-sizing:border-box;}
      html,body{margin:0;padding:0;background:#05091A;}
      ::-webkit-scrollbar{display:none;}
      @keyframes pulse{0%,100%{opacity:.25;transform:scale(.8)}50%{opacity:1;transform:scale(1.2)}}
      @keyframes fadeUp{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:translateY(0)}}
      @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
      @keyframes slideDown{from{opacity:0;transform:translateY(-10px)}to{opacity:1;transform:translateY(0)}}
      @keyframes fadeIn{from{opacity:0}to{opacity:1}}
      .fu {animation:fadeUp .32s cubic-bezier(.22,1,.36,1) both}
      .fu1{animation:fadeUp .32s .08s cubic-bezier(.22,1,.36,1) both}
      .fu2{animation:fadeUp .32s .16s cubic-bezier(.22,1,.36,1) both}
      .fu3{animation:fadeUp .32s .24s cubic-bezier(.22,1,.36,1) both}
      .fu4{animation:fadeUp .32s .32s cubic-bezier(.22,1,.36,1) both}
      button{-webkit-tap-highlight-color:transparent;}
      input::placeholder,textarea::placeholder{color:#334D72;}
    `}</style>
  );
}

// ─── Shared UI ────────────────────────────────────────────────────────────────
const Tag = ({ color, children }) => (
  <span style={{ background:color+"1A", border:`1px solid ${color}44`, color, borderRadius:6, padding:"2px 8px", fontSize:9, fontWeight:700, letterSpacing:1.2, display:"inline-block", textTransform:"uppercase", fontFamily:mono }}>
    {children}
  </span>
);

function Avatar({ name, size=40, onClick }) {
  const initials = name?.split(" ").map(w=>w[0]).join("").toUpperCase().slice(0,2) || "?";
  return (
    <div onClick={onClick} style={{ width:size, height:size, borderRadius:"50%", background:`linear-gradient(135deg,${C.accent},${C.cyan})`, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, boxShadow:`0 0 0 2px ${C.bg}, 0 0 20px rgba(59,130,246,0.35)`, cursor:onClick?"pointer":"default" }}>
      <span style={{ fontFamily:disp, fontWeight:800, fontSize:size*0.36, color:"#fff" }}>{initials}</span>
    </div>
  );
}

function Toast({ msg, onClose }) {
  useEffect(() => { const t = setTimeout(onClose, 3000); return () => clearTimeout(t); }, []);
  return (
    <div style={{ position:"fixed", top:70, left:"50%", transform:"translateX(-50%)", background:C.card2, border:`1px solid ${C.borderB}`, borderRadius:14, padding:"12px 22px", fontSize:12, fontFamily:mono, color:C.text, zIndex:9999, whiteSpace:"nowrap", boxShadow:`0 12px 50px #000000AA`, backdropFilter:"blur(24px)" }}>
      {msg}
    </div>
  );
}

function Modal({ title, children, onClose }) {
  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(5,9,26,0.88)", backdropFilter:"blur(16px)", zIndex:400, display:"flex", alignItems:"flex-end" }} onClick={onClose}>
      <div style={{ background:C.card, borderRadius:"28px 28px 0 0", width:"100%", maxWidth:480, margin:"0 auto", padding:"24px 20px 48px", border:`1px solid ${C.borderB}`, borderBottom:"none" }} onClick={e=>e.stopPropagation()}>
        <div style={{ width:40, height:4, background:C.muted, borderRadius:2, margin:"0 auto 22px", opacity:0.5 }}/>
        {title && <div style={{ fontFamily:disp, fontWeight:800, fontSize:20, marginBottom:20, color:C.text }}>{title}</div>}
        {children}
      </div>
    </div>
  );
}

const GCard = ({ children, style={}, onClick, className="" }) => (
  <div onClick={onClick} className={className} style={{ background:C.glass, backdropFilter:"blur(24px)", border:`1px solid ${C.borderB}`, borderRadius:20, ...style }}>
    {children}
  </div>
);

const Stat = ({ value, label, color }) => (
  <div style={{ flex:1, background:C.card2, border:`1px solid ${C.border}`, borderRadius:16, padding:"15px 10px", textAlign:"center" }}>
    <div style={{ fontFamily:disp, fontWeight:900, fontSize:22, color:color||C.accentB, lineHeight:1 }}>{value}</div>
    <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.4, marginTop:6, fontFamily:mono }}>{label}</div>
  </div>
);

const BtnPrimary = ({ onClick, children, style={}, disabled=false }) => (
  <button onClick={onClick} disabled={disabled} style={{ background:disabled?C.muted:`linear-gradient(135deg,${C.accent},${C.cyan})`, color:"#fff", border:"none", borderRadius:16, padding:"17px 0", width:"100%", fontSize:15, fontFamily:disp, fontWeight:800, cursor:disabled?"not-allowed":"pointer", boxShadow:disabled?"none":`0 8px 32px rgba(59,130,246,0.35)`, letterSpacing:0.3, ...style }}>
    {children}
  </button>
);

const BtnGhost = ({ onClick, children, danger=false, style={} }) => (
  <button onClick={onClick} style={{ background:danger?`${C.red}10`:C.card2, border:`1px solid ${danger?C.red+"35":C.border}`, borderRadius:16, padding:"15px 0", width:"100%", fontSize:14, fontFamily:disp, fontWeight:700, color:danger?C.red:C.dim, cursor:"pointer", ...style }}>
    {children}
  </button>
);

const inpStyle = { background:"rgba(11,18,40,0.9)", border:`1px solid ${C.borderB}`, borderRadius:14, padding:"14px 16px", color:C.text, fontSize:14, fontFamily:mono, outline:"none", width:"100%", boxSizing:"border-box" };

// ─── Icons ────────────────────────────────────────────────────────────────────
const CamIco  = () => <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/></svg>;
const BellIco = () => <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/></svg>;

// ─── Notifications Panel ──────────────────────────────────────────────────────
function NotificationsPanel({ notifications, onClose, onMarkRead, onClearAll }) {
  return (
    <div style={{ position:"fixed", inset:0, zIndex:200 }} onClick={onClose}>
      <div style={{ position:"absolute", top:62, right:16, width:300, background:C.card, border:`1px solid ${C.borderB}`, borderRadius:20, overflow:"hidden", boxShadow:`0 20px 60px #000000CC`, animation:"slideDown .2s ease both" }} onClick={e=>e.stopPropagation()}>
        <div style={{ padding:"14px 16px 10px", display:"flex", justifyContent:"space-between", alignItems:"center", borderBottom:`1px solid ${C.border}` }}>
          <span style={{ fontFamily:disp, fontWeight:700, fontSize:15, color:C.text }}>Notifications</span>
          {notifications.some(n=>!n.read) && (
            <button onClick={onClearAll} style={{ background:"none", border:"none", color:C.accentB, fontFamily:mono, fontSize:10, cursor:"pointer", letterSpacing:0.5 }}>
              Mark all read
            </button>
          )}
        </div>
        {notifications.length === 0 ? (
          <div style={{ padding:"30px 16px", textAlign:"center", color:C.muted, fontFamily:mono, fontSize:12 }}>
            All caught up ✓
          </div>
        ) : (
          <div style={{ maxHeight:340, overflowY:"auto" }}>
            {notifications.map(n => (
              <div key={n.id} onClick={()=>onMarkRead(n.id)} style={{ padding:"12px 16px", borderBottom:`1px solid ${C.border}`, display:"flex", gap:10, alignItems:"flex-start", background:n.read?"none":`${C.accent}08`, cursor:"pointer" }}>
                <div style={{ fontSize:18, flexShrink:0 }}>{n.icon}</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:12, color:n.read?C.dim:C.text, fontFamily:mono, lineHeight:1.5 }}>{n.text}</div>
                  <div style={{ fontSize:10, color:C.muted, fontFamily:mono, marginTop:3 }}>{n.time}</div>
                </div>
                {!n.read && <div style={{ width:7, height:7, borderRadius:"50%", background:C.accentB, flexShrink:0, marginTop:4, boxShadow:`0 0 8px ${C.accentB}` }}/>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Bottom Nav ───────────────────────────────────────────────────────────────
function BottomNav({ tab, setTab, onSell, unread }) {
  const items = [
    { id:"home",     label:"Home",     icon:<svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><path d="M3 9.5L12 3l9 6.5V20a1 1 0 01-1 1H4a1 1 0 01-1-1V9.5z"/><path d="M9 21V12h6v9"/></svg> },
    { id:"reel",     label:"My Items",   icon:<svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg> },
    { id:"sell",     special:true },
    { id:"messages", label:"Inbox",    icon:<svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>, badge:unread },
    { id:"profile",  label:"Profile",  icon:<svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg> },
  ];
  return (
    <div style={{ position:"fixed", bottom:0, left:0, right:0, zIndex:100 }}>
      <div style={{ maxWidth:480, margin:"0 auto", background:"rgba(7,12,30,0.96)", backdropFilter:"blur(28px)", borderTop:`1px solid ${C.borderB}`, display:"flex", justifyContent:"space-around", alignItems:"center", padding:"10px 6px 28px" }}>
        {items.map(item => {
          if (item.special) return (
            <button key="sell" onClick={onSell}
              style={{ background:`linear-gradient(135deg,${C.accent},${C.cyan})`, border:"none", borderRadius:20, width:56, height:56, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", marginTop:-22, boxShadow:`0 6px 28px rgba(59,130,246,0.55), 0 0 0 4px rgba(59,130,246,0.12)`, transition:"transform .12s", flexShrink:0 }}
              onMouseDown={e=>e.currentTarget.style.transform="scale(0.9)"}
              onMouseUp={e=>e.currentTarget.style.transform="scale(1)"}
              onTouchStart={e=>e.currentTarget.style.transform="scale(0.9)"}
              onTouchEnd={e=>e.currentTarget.style.transform="scale(1)"}>
              <svg width="22" height="22" fill="none" stroke="#fff" strokeWidth="2.5" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
          );
          const active = tab === item.id;
          return (
            <button key={item.id} onClick={()=>setTab(item.id)} style={{ background:"none", border:"none", cursor:"pointer", display:"flex", flexDirection:"column", alignItems:"center", gap:5, padding:"0 10px", position:"relative", flexShrink:0 }}>
              <div style={{ color:active?C.accentB:C.muted, transition:"color .15s" }}>{item.icon}</div>
              <span style={{ fontSize:9, color:active?C.accentB:C.muted, fontFamily:mono, letterSpacing:0.8, textTransform:"uppercase" }}>{item.label}</span>
              {active && <div style={{ position:"absolute", bottom:-10, width:4, height:4, borderRadius:"50%", background:C.accentB, boxShadow:`0 0 10px ${C.accentB}` }}/>}
              {item.badge && <div style={{ position:"absolute", top:-2, right:6, width:8, height:8, borderRadius:"50%", background:C.red, border:`2px solid ${C.deep}`, boxShadow:`0 0 8px ${C.red}99` }}/>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── Product Detail ───────────────────────────────────────────────────────────
function ProductDetail({ listing, onBack, onMarkSold, onDelete, onMessage, toast }) {
  const [showDelete, setShowDelete] = useState(false);
  const [showOffer,  setShowOffer]  = useState(false);
  const [offerAmt,   setOfferAmt]   = useState("");
  const [offerSent,  setOfferSent]  = useState(false);
  const [editPrice,  setEditPrice]  = useState(false);
  const [newPrice,   setNewPrice]   = useState(String(listing.price));

  const applyPrice = () => {
    const p = parseFloat(newPrice);
    if (!isNaN(p) && p > 0) { listing.price = p; listing.payout = calcPayout(p).youGet; toast("Price updated ✓"); setEditPrice(false); }
  };

  return (
    <div style={{ background:C.bg, minHeight:"100vh", position:"fixed", inset:0, zIndex:150, overflowY:"auto", paddingBottom:40 }}>
      <GFonts/>
      <div style={{ position:"relative" }}>
        <img src={listing.img} alt={listing.title} style={{ width:"100%", height:320, objectFit:"cover", display:"block" }}/>
        <div style={{ position:"absolute", inset:0, background:`linear-gradient(to bottom, rgba(5,9,26,0.45) 0%, transparent 40%, ${C.bg} 100%)` }}/>
        <button onClick={onBack} style={{ position:"absolute", top:18, left:18, background:"rgba(5,9,26,0.7)", backdropFilter:"blur(16px)", border:`1px solid ${C.borderB}`, borderRadius:14, width:44, height:44, color:C.text, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>←</button>
        {listing.mine && listing.status==="active" && (
          <button onClick={()=>setShowDelete(true)} style={{ position:"absolute", top:18, right:18, background:"rgba(5,9,26,0.7)", backdropFilter:"blur(16px)", border:`1px solid rgba(244,63,94,0.35)`, borderRadius:14, width:44, height:44, color:C.red, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" }}>✕</button>
        )}
      </div>

      <div style={{ padding:"16px 20px", maxWidth:480, margin:"0 auto" }}>
        <div className="fu" style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:12 }}>
          <div style={{ fontFamily:disp, fontWeight:900, fontSize:26, lineHeight:1.2, flex:1, marginRight:14, color:C.text }}>{listing.title}</div>
          <div style={{ flexShrink:0 }}>
            {listing.mine && listing.status==="active" && editPrice ? (
              <div style={{ display:"flex", gap:8 }}>
                <input value={newPrice} onChange={e=>setNewPrice(e.target.value)} style={{ background:C.card2, border:`1px solid ${C.accent}`, borderRadius:12, padding:"8px 12px", color:C.text, fontFamily:disp, fontWeight:900, fontSize:20, width:84, outline:"none", textAlign:"center" }}/>
                <button onClick={applyPrice} style={{ background:C.accent, border:"none", borderRadius:12, padding:"8px 14px", color:"#fff", cursor:"pointer" }}>✓</button>
              </div>
            ) : (
              <div onClick={()=>listing.mine&&listing.status==="active"&&setEditPrice(true)}>
                <div style={{ fontFamily:disp, fontWeight:900, fontSize:34, color:listing.status==="sold"?C.green:C.accentB, lineHeight:1 }}>${listing.price}</div>
                {listing.mine && listing.status==="active" && <div style={{ fontSize:8, color:C.muted, textAlign:"right", fontFamily:mono, letterSpacing:0.8, marginTop:3 }}>TAP TO EDIT</div>}
              </div>
            )}
          </div>
        </div>

        <div className="fu1" style={{ display:"flex", gap:7, flexWrap:"wrap", marginBottom:18 }}>
          <Tag color={listing.status==="sold"?C.green:C.accentB}>{listing.status==="sold"?"Sold":"Available"}</Tag>
          {listing.mine && <Tag color={C.cyan}>Your Listing</Tag>}
          <span style={{ fontSize:12, color:C.dim, fontFamily:mono, alignSelf:"center" }}>{listing.location||"Local pickup"}</span>
        </div>

        <div className="fu2" style={{ display:"flex", gap:10, marginBottom:18 }}>
          <Stat value={listing.views||0} label="Views"/>
          <Stat value={listing.offers||0} label="Offers"/>
          <Stat value={listing.daysAgo===0?"Today":`${listing.daysAgo}d`} label="Listed"/>
        </div>

        <GCard className="fu3" style={{ padding:"14px 16px", marginBottom:14, display:"flex", alignItems:"center", gap:14 }}>
          <Avatar name={listing.seller} size={48}/>
          <div>
            <div style={{ fontFamily:disp, fontWeight:700, fontSize:15, color:C.text }}>{listing.seller}</div>
            <div style={{ fontSize:11, color:C.dim, fontFamily:mono, marginTop:3 }}>{listing.daysAgo===0?"Posted today":`Posted ${listing.daysAgo}d ago`} · Verified</div>
          </div>
        </GCard>

        <GCard className="fu4" style={{ padding:"14px 16px", marginBottom:18 }}>
          <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.6, marginBottom:8, fontFamily:mono }}>About</div>
          <div style={{ fontSize:13, color:C.dim, lineHeight:1.8, fontFamily:mono }}>{listing.description}</div>
        </GCard>

        {listing.mine && listing.status==="active" && (
          <>
            <GCard style={{ padding:"16px 18px", marginBottom:12 }}>
              <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, fontFamily:mono, marginBottom:8, color:C.dim }}>
                <span>List price</span><span style={{ color:C.text }}>${listing.price}</span>
              </div>
              <div style={{ height:1, background:C.border, margin:"10px 0" }}/>
              <div style={{ display:"flex", justifyContent:"space-between", fontFamily:disp, fontWeight:700, fontSize:17 }}>
                <span style={{ color:C.text }}>Your Payout</span>
                <span style={{ color:C.green }}>${(listing.payout||calcPayout(listing.price).youGet).toFixed(2)}</span>
              </div>
              <div style={{ fontSize:9, color:C.muted, marginTop:6, fontFamily:mono }}>After all fees, cuts & taxes</div>
            </GCard>
            <BtnGhost onClick={()=>{onMarkSold(listing.id);onBack();}} style={{ marginBottom:10 }}>✓ Mark as Sold</BtnGhost>
            <BtnGhost onClick={()=>setShowDelete(true)} danger>Delete Listing</BtnGhost>
          </>
        )}

        {!listing.mine && listing.status!=="sold" && (
          <div style={{ display:"flex", gap:10 }}>
            <button onClick={()=>{onMessage(listing);onBack();}} style={{ flex:1, background:C.card2, color:C.text, border:`1px solid ${C.borderB}`, borderRadius:16, padding:"16px 0", fontSize:14, fontFamily:disp, fontWeight:700, cursor:"pointer" }}>Message</button>
            <BtnPrimary onClick={()=>setShowOffer(true)} style={{ flex:1, width:"auto" }}>Make Offer</BtnPrimary>
          </div>
        )}
      </div>

      {showDelete && (
        <Modal title="Delete listing?" onClose={()=>setShowDelete(false)}>
          <div style={{ fontSize:13, color:C.dim, fontFamily:mono, marginBottom:22, lineHeight:1.7 }}>Remove "{listing.title}" permanently?</div>
          <div style={{ display:"flex", gap:10 }}>
            <button onClick={()=>setShowDelete(false)} style={{ flex:1, background:C.card2, border:`1px solid ${C.border}`, borderRadius:14, padding:"14px 0", color:C.text, fontFamily:disp, fontWeight:700, cursor:"pointer" }}>Cancel</button>
            <button onClick={()=>{onDelete(listing.id);setShowDelete(false);onBack();}} style={{ flex:1, background:C.red, border:"none", borderRadius:14, padding:"14px 0", color:"#fff", fontFamily:disp, fontWeight:700, cursor:"pointer" }}>Delete</button>
          </div>
        </Modal>
      )}

      {showOffer && (
        <Modal title="Make an offer" onClose={()=>setShowOffer(false)}>
          {offerSent ? (
            <div style={{ textAlign:"center", padding:"28px 0" }}>
              <div style={{ fontSize:44, marginBottom:14 }}>🎯</div>
              <div style={{ fontFamily:disp, fontWeight:900, fontSize:20, color:C.green }}>Offer Sent!</div>
              <div style={{ fontSize:12, color:C.dim, fontFamily:mono, marginTop:8 }}>Seller will respond shortly.</div>
            </div>
          ) : (
            <>
              <div style={{ fontSize:11, color:C.dim, fontFamily:mono, marginBottom:14 }}>{listing.title} · Listed at <span style={{ color:C.accentB }}>${listing.price}</span></div>
              <input type="number" placeholder={`e.g. $${Math.round(listing.price*0.85)}`} value={offerAmt} onChange={e=>setOfferAmt(e.target.value)}
                style={{ ...inpStyle, textAlign:"center", fontSize:30, fontFamily:disp, fontWeight:900, borderRadius:16, padding:"18px", marginBottom:16 }}/>
              <BtnPrimary onClick={()=>{if(offerAmt&&!isNaN(offerAmt)){setOfferSent(true);}}}>Send Offer →</BtnPrimary>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

// ─── Messages Tab ─────────────────────────────────────────────────────────────
function MessagesTab({ conversations, setConversations, clearMessageBadge }) {
  const [active, setActive] = useState(null);
  const [input,  setInput]  = useState("");
  const endRef = useRef(null);
  useEffect(()=>{ endRef.current?.scrollIntoView({ behavior:"smooth" }); }, [active]);

  const openConvo = (c) => {
    c.unread = false;
    setActive(c);
    setConversations([...conversations]);
    clearMessageBadge(); // clear the red dot on nav
  };

  if (active) {
    const send = () => {
      if (!input.trim()) return;
      active.messages.push({ mine:true, text:input.trim() });
      setInput(""); setActive({...active}); setConversations([...conversations]);
    };
    return (
      <div style={{ display:"flex", flexDirection:"column", height:"calc(100vh - 58px)", position:"relative", zIndex:120 }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${C.border}`, display:"flex", alignItems:"center", gap:12 }}>
          <button onClick={()=>setActive(null)} style={{ background:"none", border:"none", color:C.accentB, fontSize:22, cursor:"pointer", padding:0 }}>←</button>
          <Avatar name={active.seller} size={38}/>
          <div>
            <div style={{ fontWeight:700, fontSize:14, color:C.text, fontFamily:disp }}>{active.seller}</div>
            <div style={{ fontSize:10, color:C.dim, fontFamily:mono, marginTop:2 }}>{active.item}</div>
          </div>
        </div>
        <div style={{ flex:1, overflowY:"auto", padding:"18px 20px", display:"flex", flexDirection:"column", gap:10 }}>
          {active.messages.map((m,i)=>(
            <div key={i} style={{ display:"flex", justifyContent:m.mine?"flex-end":"flex-start" }}>
              <div style={{ background:m.mine?`linear-gradient(135deg,${C.accent},${C.cyan})`:C.card2, border:m.mine?"none":`1px solid ${C.borderB}`, borderRadius:m.mine?"20px 20px 4px 20px":"20px 20px 20px 4px", padding:"11px 16px", maxWidth:"76%", fontSize:13, fontFamily:mono, color:m.mine?"#fff":C.dim, lineHeight:1.6 }}>{m.text}</div>
            </div>
          ))}
          <div ref={endRef}/>
        </div>
        <div style={{ padding:"12px 20px 100px", borderTop:`1px solid ${C.border}`, display:"flex", gap:10, background:C.bg }}>
          <input value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&send()} placeholder="Message..." style={{ flex:1, background:C.card2, border:`1px solid ${C.borderB}`, borderRadius:26, padding:"13px 18px", color:C.text, fontFamily:mono, fontSize:13, outline:"none" }}/>
          <button onClick={send} style={{ background:`linear-gradient(135deg,${C.accent},${C.cyan})`, border:"none", borderRadius:"50%", width:48, height:48, flexShrink:0, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", boxShadow:`0 4px 18px rgba(59,130,246,0.5)` }}>
            <svg width="18" height="18" fill="none" stroke="#fff" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ padding:"20px 20px 100px" }}>
      <div style={{ fontFamily:disp, fontWeight:900, fontSize:26, marginBottom:22, color:C.text }}>Messages</div>
      {conversations.length===0 ? (
        <div style={{ textAlign:"center", padding:"80px 0", color:C.muted, fontFamily:mono, fontSize:13 }}>
          <div style={{ fontSize:44, marginBottom:16, opacity:0.2 }}>✉</div>No messages yet
        </div>
      ) : conversations.map((c,i)=>(
        <div key={i} onClick={()=>openConvo(c)} style={{ cursor:"pointer", background:C.card, border:`1px solid ${c.unread?C.borderB:C.border}`, borderRadius:18, padding:"14px 16px", marginBottom:10, display:"flex", gap:14, alignItems:"center" }}>
          <Avatar name={c.seller} size={46}/>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ display:"flex", justifyContent:"space-between", marginBottom:3 }}>
              <span style={{ fontWeight:700, fontSize:14, color:C.text, fontFamily:disp }}>{c.seller}</span>
              <span style={{ fontSize:9, color:C.muted, fontFamily:mono }}>Now</span>
            </div>
            <div style={{ fontSize:11, color:C.dim, fontFamily:mono, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{c.item}</div>
            <div style={{ fontSize:11, color:C.muted, fontFamily:mono, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", marginTop:2 }}>{c.messages[c.messages.length-1]?.text}</div>
          </div>
          {c.unread && <div style={{ width:10, height:10, background:C.accent, borderRadius:"50%", flexShrink:0, boxShadow:`0 0 12px ${C.accent}` }}/>}
        </div>
      ))}
    </div>
  );
}

// ─── Home Tab ─────────────────────────────────────────────────────────────────
function HomeTab({ user, onSell, listings, onListingClick }) {
  const myListings = listings.filter(l=>l.mine);
  const sold       = myListings.filter(l=>l.status==="sold");
  const active     = myListings.filter(l=>l.status==="active");
  const earned     = sold.reduce((s,l)=>s+(l.payout||0), 0);
  const nearby     = listings.filter(l=>!l.mine&&l.status==="active").slice(0,4);

  return (
    <div style={{ padding:"0 20px 100px" }}>
      <div className="fu" style={{ paddingTop:26, paddingBottom:22, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
        <div>
          <div style={{ fontSize:10, color:C.muted, letterSpacing:2.5, textTransform:"uppercase", marginBottom:5, fontFamily:mono }}>Welcome back</div>
          <div style={{ fontFamily:disp, fontWeight:900, fontSize:30, color:C.text }}>{user.name.split(" ")[0]} 👋</div>
        </div>
        <Avatar name={user.name} size={48}/>
      </div>

      {/* Balance */}
      <div className="fu1" style={{ position:"relative", borderRadius:24, overflow:"hidden", marginBottom:14, padding:"26px 22px" }}>
        <div style={{ position:"absolute", inset:0, background:`linear-gradient(135deg,rgba(59,130,246,0.18),rgba(34,211,238,0.08),${C.card})`, border:`1px solid ${C.borderB}`, borderRadius:24 }}/>
        <div style={{ position:"absolute", top:-50, right:-50, width:180, height:180, borderRadius:"50%", background:`radial-gradient(${C.accent}30,transparent 70%)`, pointerEvents:"none" }}/>
        <div style={{ position:"relative" }}>
          <div style={{ fontSize:9, color:C.dim, textTransform:"uppercase", letterSpacing:2.2, marginBottom:8, fontFamily:mono }}>Total Balance</div>
          <div style={{ fontFamily:disp, fontWeight:900, fontSize:58, color:C.accentB, letterSpacing:-3, lineHeight:1 }}>${earned.toFixed(2)}</div>
          <div style={{ fontSize:11, color:C.dim, marginTop:12, fontFamily:mono }}>{sold.length} sold · {active.length} active</div>
        </div>
      </div>

      <BtnPrimary onClick={onSell} style={{ marginBottom:24 }}>
        <span style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:10 }}>
          <CamIco/> SNAP & SELL
        </span>
      </BtnPrimary>

      {myListings.length>0 && (
        <div className="fu3">
          <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, marginBottom:14, fontFamily:mono }}>Your Listings</div>
          {myListings.map(l=>(
            <div key={l.id} onClick={()=>onListingClick(l)} style={{ cursor:"pointer", background:C.card, border:`1px solid ${C.border}`, borderRadius:18, padding:"14px 16px", marginBottom:10, display:"flex", alignItems:"center", gap:14 }}
              onMouseEnter={e=>e.currentTarget.style.borderColor=C.borderB}
              onMouseLeave={e=>e.currentTarget.style.borderColor=C.border}>
              <img src={l.img} alt="" style={{ width:56, height:56, borderRadius:14, objectFit:"cover", flexShrink:0 }}/>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:14, fontWeight:700, marginBottom:6, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", color:C.text, fontFamily:disp }}>{l.title}</div>
                <div style={{ display:"flex", gap:7, alignItems:"center" }}>
                  <Tag color={l.status==="sold"?C.green:C.amber}>{l.status}</Tag>
                  <span style={{ fontSize:10, color:C.muted, fontFamily:mono }}>{l.views||0}v · {l.offers||0} offers</span>
                </div>
              </div>
              <div style={{ textAlign:"right", flexShrink:0 }}>
                <div style={{ fontFamily:disp, fontWeight:900, fontSize:17, color:l.status==="sold"?C.green:C.text }}>${l.price}</div>
                {l.status==="sold" && <div style={{ fontSize:9, color:C.dim, fontFamily:mono, marginTop:3 }}>got ${l.payout?.toFixed(2)}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {nearby.length>0 && (
        <div className="fu4">
          <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:2, margin:"24px 0 14px", fontFamily:mono }}>Near You</div>
          <div style={{ display:"flex", gap:12, overflowX:"auto", paddingBottom:4, marginRight:-20, paddingRight:20 }}>
            {nearby.map(l=>(
              <div key={l.id} onClick={()=>onListingClick(l)} style={{ cursor:"pointer", flexShrink:0, width:154, background:C.card, border:`1px solid ${C.border}`, borderRadius:18, overflow:"hidden" }}>
                <div style={{ position:"relative" }}>
                  <img src={l.img} alt="" style={{ width:"100%", height:106, objectFit:"cover", display:"block" }}/>
                  {(l.views||0)>20 && <div style={{ position:"absolute", top:8, right:8 }}><Tag color={C.amber}>🔥</Tag></div>}
                </div>
                <div style={{ padding:"10px 12px 14px" }}>
                  <div style={{ fontSize:12, fontWeight:600, marginBottom:5, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", color:C.text, fontFamily:disp }}>{l.title}</div>
                  <div style={{ fontFamily:disp, fontWeight:900, fontSize:15, color:C.accentB }}>${l.price}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Sell Tab ─────────────────────────────────────────────────────────────────
function SellTab({ onDone, onAddListing, user, account, onUpgradeNeeded }) {
  const [step,         setStep]         = useState("snap");
  const [photoUrl,     setPhotoUrl]     = useState(null);
  const [scan,         setScan]         = useState(null);
  const [listing,      setListing]      = useState(null);  // {wantAmount, listAt, markup, appCutPct}
  const [wantAmount,   setWantAmount]   = useState("");
  const [description,  setDescription]  = useState("");
  const [manualName,   setManualName]   = useState("");   // typed item name when AI can't read it
  const fileRef = useRef();

  const reset = () => { setStep("snap"); setPhotoUrl(null); setScan(null); setListing(null); setWantAmount(""); setDescription(""); setManualName(""); };

  const handlePhoto = async (file) => {
    setPhotoUrl(URL.createObjectURL(file));
    setStep("scanning");
    const b64 = await toBase64(file);
    const result = await callClaude(b64, file.type||"image/jpeg");
    // If the AI couldn't read it (no backend / blocked), fall back to manual entry
    // instead of rejecting — the seller just types the item name themselves.
    if (result.sellable) {
      setScan(result);
      setStep("condition");
    } else {
      setStep("manual");
    }
  };

  // Seller skips AI and just types what the item is + names their price
  const submitManual = () => {
    if (!manualName.trim()) return;
    const w = parseFloat(wantAmount);
    if (isNaN(w) || w <= 0) return;
    setScan({ item_name: manualName.trim() });
    setListing(calcListPrice(w, account?.plan));
    setStep("result");
  };

  const handleCondition = (good) => {
    // Suggest what the seller could reasonably WANT (their pocket amount)
    // Based on the item's value range and condition answer.
    const itemValue = good ? scan.rough_high : scan.rough_low;
    // Default suggested "want" = roughly 75% of item value (realistic for used goods)
    const suggestedWant = Math.max(5, Math.round(itemValue * 0.75));
    setWantAmount(String(suggestedWant));
    setListing(calcListPrice(suggestedWant, account?.plan));
    setStep("result");
  };

  const applyWant = () => {
    const w = parseFloat(wantAmount);
    if (!isNaN(w) && w > 0) {
      setListing(calcListPrice(w, account?.plan));
    }
  };

  const submit = () => {
    const newListing = {
      id: Date.now(),
      mine: true,
      title: scan.item_name,
      price: listing.listAt,          // what buyers see / what it's listed at
      payout: listing.wantAmount,     // what the seller pockets (their target)
      img: photoUrl,
      seller: user?.name || "You",
      status: "active",
      daysAgo: 0,
      location: "Your Area",
      views: 0,
      offers: 0,
      description: description || "Scanned & verified by SnapSell AI.",
    };
    onAddListing(newListing);
    onDone();
  };

  return (
    <div style={{ padding:"20px 20px 100px" }}>
      <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display:"none" }} onChange={e=>e.target.files[0]&&handlePhoto(e.target.files[0])}/>

      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:26 }}>
        <div style={{ fontFamily:disp, fontWeight:900, fontSize:26, color:C.text }}>New Listing</div>
        {step!=="snap" && <button onClick={reset} style={{ background:C.card2, border:`1px solid ${C.border}`, borderRadius:10, padding:"7px 16px", color:C.dim, fontSize:11, fontFamily:mono, cursor:"pointer" }}>✕ Reset</button>}
      </div>

      {step==="snap" && (() => {
        const isPremium  = account?.plan === "premium";
        const curMonth   = getUploadMonth();
        const uploads    = account?.uploadMonth === curMonth ? (account?.monthlyUploads||0) : 0;
        const atLimit    = !isPremium && uploads >= FREE_UPLOAD_LIMIT;
        const remaining  = FREE_UPLOAD_LIMIT - uploads;
        const handleSnap = () => atLimit ? onUpgradeNeeded() : fileRef.current.click();
        return (
          <div className="fu">
            {/* Usage bar for free users */}
            {!isPremium && (
              <div style={{ background:C.card2, border:`1px solid ${C.border}`, borderRadius:14, padding:"12px 16px", marginBottom:16 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
                  <span style={{ fontSize:11, color:C.dim, fontFamily:mono }}>
                    {atLimit ? "Monthly limit reached" : `${remaining} listing${remaining!==1?"s":""} left this month`}
                  </span>
                  <span onClick={onUpgradeNeeded} style={{ fontSize:10, color:C.accentB, fontFamily:mono, cursor:"pointer", textDecoration:"underline" }}>
                    {isPremium ? "Premium ⚡" : "Upgrade"}
                  </span>
                </div>
                <div style={{ height:5, background:C.border, borderRadius:4, overflow:"hidden" }}>
                  <div style={{ height:"100%", width:`${Math.min((uploads/FREE_UPLOAD_LIMIT)*100,100)}%`, background:atLimit?C.red:`linear-gradient(90deg,${C.accent},${C.cyan})`, borderRadius:4, transition:"width .4s" }}/>
                </div>
                <div style={{ fontSize:9, color:C.muted, fontFamily:mono, marginTop:5 }}>{uploads}/{FREE_UPLOAD_LIMIT} used · resets monthly</div>
              </div>
            )}
            {isPremium && (
              <div style={{ background:`${C.accent}0A`, border:`1px solid ${C.accentB}25`, borderRadius:14, padding:"10px 16px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                <span style={{ fontSize:11, color:C.dim, fontFamily:mono }}>Unlimited listings</span>
                <Tag color={C.accentB}>⚡ Premium</Tag>
              </div>
            )}
            <div onClick={handleSnap} style={{ border:`1.5px dashed ${atLimit?C.red+"55":C.borderB}`, borderRadius:24, height:220, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", cursor:"pointer", marginBottom:18, gap:14, background:"rgba(59,130,246,0.03)" }}
              onMouseEnter={e=>{e.currentTarget.style.background=atLimit?"rgba(244,63,94,0.04)":"rgba(59,130,246,0.07)";}}
              onMouseLeave={e=>{e.currentTarget.style.background="rgba(59,130,246,0.03)";}}>
              <div style={{ width:72, height:72, borderRadius:"50%", background:atLimit?"rgba(244,63,94,0.12)":"rgba(59,130,246,0.12)", border:`1px solid ${atLimit?C.red+"44":C.borderB}`, display:"flex", alignItems:"center", justifyContent:"center", color:atLimit?C.red:C.accentB }}>
                {atLimit ? <span style={{ fontSize:28 }}>🔒</span> : <CamIco/>}
              </div>
              <div style={{ fontSize:14, color:atLimit?C.red:C.dim, fontFamily:mono }}>{atLimit ? "Upgrade to keep listing" : "tap to snap or upload photo"}</div>
              <div style={{ fontSize:9, color:C.muted, fontFamily:mono, letterSpacing:1.8, textTransform:"uppercase" }}>{atLimit ? `${FREE_UPLOAD_LIMIT}/month limit reached` : "AI prices it instantly"}</div>
            </div>
            <BtnPrimary onClick={handleSnap}>{atLimit ? "UPGRADE TO CONTINUE →" : "TAKE A PHOTO"}</BtnPrimary>
            {!atLimit && (
              <button onClick={()=>{ setPhotoUrl(null); setStep("manual"); }} style={{ background:"none", border:"none", color:C.muted, fontFamily:mono, fontSize:12, cursor:"pointer", width:"100%", marginTop:14, textDecoration:"underline" }}>
                or enter it manually (no photo)
              </button>
            )}
          </div>
        );
      })()}

      {step==="scanning" && (
        <div className="fu">
          {photoUrl && <img src={photoUrl} alt="" style={{ width:"100%", height:210, objectFit:"cover", borderRadius:20, marginBottom:18 }}/>}
          <GCard style={{ padding:"34px 22px", textAlign:"center" }}>
            <div style={{ width:52, height:52, borderRadius:"50%", background:"rgba(59,130,246,0.12)", border:`1px solid ${C.borderB}`, display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 18px", animation:"spin 2s linear infinite" }}>
              <svg width="22" height="22" fill="none" stroke={C.accentB} strokeWidth="2" viewBox="0 0 24 24"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
            </div>
            <div style={{ fontFamily:disp, fontWeight:800, fontSize:18, marginBottom:8, color:C.text }}>Analyzing item...</div>
            <div style={{ fontSize:12, color:C.dim, fontFamily:mono }}>AI pricing in progress</div>
          </GCard>
        </div>
      )}

      {step==="rejected" && (
        <div className="fu">
          {photoUrl && <img src={photoUrl} alt="" style={{ width:"100%", height:200, objectFit:"cover", borderRadius:20, marginBottom:16, opacity:0.4 }}/>}
          <GCard style={{ padding:"30px 22px", marginBottom:16, textAlign:"center", borderColor:`${C.red}35` }}>
            <div style={{ fontSize:44, marginBottom:12 }}>🚫</div>
            <div style={{ fontFamily:disp, fontWeight:900, fontSize:18, color:C.red, marginBottom:10 }}>Can't be listed</div>
            <div style={{ fontSize:13, color:C.dim, fontFamily:mono, lineHeight:1.7 }}>{scan?.unsellable_reason||"This item can't be listed."}</div>
          </GCard>
          <BtnPrimary onClick={reset}>Try Another Item</BtnPrimary>
        </div>
      )}

      {step==="manual" && (
        <div className="fu">
          {photoUrl && <img src={photoUrl} alt="" style={{ width:"100%", height:200, objectFit:"cover", borderRadius:20, marginBottom:16 }}/>}
          <GCard style={{ padding:"18px 18px", marginBottom:14 }}>
            <div style={{ fontSize:11, color:C.dim, fontFamily:mono, lineHeight:1.7, marginBottom:4 }}>
              ✍️ Let's do this one by hand. Just tell us what it is and what you want for it.
            </div>
          </GCard>
          <GCard style={{ padding:"18px 18px", marginBottom:14 }}>
            <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.6, marginBottom:8, fontFamily:mono }}>What is it?</div>
            <input
              value={manualName}
              onChange={e=>setManualName(e.target.value)}
              placeholder="e.g. Nike Duffel Bag"
              style={{ ...inpStyle, fontSize:16, fontFamily:disp, fontWeight:700 }}
            />
          </GCard>
          <GCard style={{ padding:"22px 20px", marginBottom:14, textAlign:"center" }}>
            <div style={{ fontSize:11, color:C.dim, textTransform:"uppercase", letterSpacing:1.6, marginBottom:14, fontFamily:mono }}>How much do you want to get?</div>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:4 }}>
              <span style={{ fontFamily:disp, fontWeight:900, fontSize:42, color:C.green }}>$</span>
              <input
                type="number"
                value={wantAmount}
                onChange={e=>setWantAmount(e.target.value)}
                placeholder="0"
                style={{ background:"none", border:"none", color:C.green, fontFamily:disp, fontWeight:900, fontSize:48, width:140, outline:"none", textAlign:"center", borderBottom:`2px solid ${C.green}55` }}
              />
            </div>
            <div style={{ fontSize:11, color:C.muted, fontFamily:mono, marginTop:8 }}>This is what lands in your pocket 💰</div>
          </GCard>
          <BtnPrimary onClick={submitManual} disabled={!manualName.trim() || !wantAmount}>Next →</BtnPrimary>
          <button onClick={reset} style={{ background:"none", border:"none", color:C.muted, fontFamily:mono, fontSize:12, cursor:"pointer", width:"100%", marginTop:12, textDecoration:"underline" }}>← start over</button>
        </div>
      )}

      {step==="condition" && (
        <div className="fu">
          {photoUrl && <img src={photoUrl} alt="" style={{ width:"100%", height:200, objectFit:"cover", borderRadius:20, marginBottom:16 }}/>}
          <GCard style={{ padding:"18px 18px", marginBottom:14 }}>
            <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.8, marginBottom:8, fontFamily:mono }}>Item Detected</div>
            <div style={{ fontFamily:disp, fontWeight:900, fontSize:22, color:C.text, marginBottom:6 }}>{scan?.item_name}</div>
            <div style={{ fontSize:11, color:C.dim, fontFamily:mono }}>Est. value: <span style={{ color:C.accentB }}>${scan?.rough_low}–${scan?.rough_high}</span></div>
          </GCard>
          <GCard style={{ padding:"18px 18px", marginBottom:18 }}>
            <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.8, marginBottom:10, fontFamily:mono }}>Quick Question</div>
            <div style={{ fontFamily:disp, fontWeight:700, fontSize:20, lineHeight:1.4, color:C.text }}>{scan?.condition_question}</div>
          </GCard>
          <div style={{ display:"flex", gap:10 }}>
            <button onClick={()=>handleCondition(false)} style={{ flex:1, background:`${C.red}12`, color:C.red, border:`1px solid ${C.red}35`, borderRadius:16, padding:"17px 0", fontSize:14, fontFamily:disp, fontWeight:700, cursor:"pointer" }}>YES, it does</button>
            <button onClick={()=>handleCondition(true)} style={{ flex:1, background:`${C.green}12`, color:C.green, border:`1px solid ${C.green}35`, borderRadius:16, padding:"17px 0", fontSize:14, fontFamily:disp, fontWeight:700, cursor:"pointer" }}>NO, it's fine</button>
          </div>
        </div>
      )}

      {step==="result" && listing && (
        <div className="fu">
          {photoUrl && <div style={{ borderRadius:20, overflow:"hidden", marginBottom:16 }}><img src={photoUrl} alt="" style={{ width:"100%", height:200, objectFit:"cover", display:"block" }}/></div>}

          {/* The seller types how much THEY want to get */}
          <GCard style={{ padding:"22px 20px", marginBottom:14, textAlign:"center" }}>
            <div style={{ fontSize:11, color:C.dim, textTransform:"uppercase", letterSpacing:1.6, marginBottom:14, fontFamily:mono }}>How much do you want to get?</div>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:4, marginBottom:6 }}>
              <span style={{ fontFamily:disp, fontWeight:900, fontSize:42, color:C.green }}>$</span>
              <input
                type="number"
                value={wantAmount}
                onChange={e=>setWantAmount(e.target.value)}
                onBlur={applyWant}
                onKeyDown={e=>e.key==="Enter"&&applyWant()}
                style={{ background:"none", border:"none", color:C.green, fontFamily:disp, fontWeight:900, fontSize:48, width:140, outline:"none", textAlign:"center", borderBottom:`2px solid ${C.green}55` }}
              />
            </div>
            <div style={{ fontSize:11, color:C.muted, fontFamily:mono, marginTop:8 }}>This is what lands in your pocket 💰</div>
          </GCard>

          {/* What we'll list it at so they actually get that */}
          <GCard style={{ padding:"18px 18px", marginBottom:14 }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
              <span style={{ fontSize:12, color:C.dim, fontFamily:mono }}>We'll list it for</span>
              <span style={{ fontFamily:disp, fontWeight:900, fontSize:24, color:C.accentB }}>${listing.listAt}</span>
            </div>
            <div style={{ height:1, background:C.border, marginBottom:12 }}/>
            <div style={{ display:"flex", justifyContent:"space-between", marginBottom:6, fontSize:12, fontFamily:mono }}>
              <span style={{ color:C.muted }}>Buyer pays</span>
              <span style={{ color:C.text }}>${listing.listAt}</span>
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", marginBottom:6, fontSize:12, fontFamily:mono }}>
              <span style={{ color:C.muted }}>Fees & our cut ({Math.round((listing.appCutPct||0.20)*100)}%)</span>
              <span style={{ color:C.dim }}>−${listing.markup}</span>
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", fontFamily:disp, fontWeight:700, fontSize:15, marginTop:8 }}>
              <span style={{ color:C.text }}>You keep</span>
              <span style={{ color:C.green }}>${listing.wantAmount}</span>
            </div>
            {account?.plan!=="premium" && (
              <div onClick={onUpgradeNeeded} style={{ marginTop:12, fontSize:10, color:C.accentB, fontFamily:mono, cursor:"pointer", textAlign:"center", textDecoration:"underline" }}>
                💡 Premium = lower fees, so you can list cheaper & sell faster
              </div>
            )}
          </GCard>

          <GCard style={{ padding:"14px 16px", marginBottom:16 }}>
            <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.6, marginBottom:8, fontFamily:mono }}>Description (optional)</div>
            <textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="Add details buyers should know..." rows={3} style={{ background:"none", border:"none", width:"100%", color:C.dim, fontFamily:mono, fontSize:13, resize:"none", outline:"none", lineHeight:1.7 }}/>
          </GCard>
          <BtnPrimary onClick={submit}>List it & sell for me →</BtnPrimary>
        </div>
      )}
    </div>
  );
}

// ─── My Listings Tab (honest: shows YOUR items + where they're posted) ─────────
function ReelTab({ listings, onListingClick }) {
  const [tab, setTab] = useState("active");
  const mine   = listings.filter(l => l.mine);
  const active = mine.filter(l => l.status==="active");
  const sold   = mine.filter(l => l.status==="sold");
  const shown  = tab==="active" ? active : sold;

  return (
    <div style={{ padding:"20px 20px 100px" }}>
      <div style={{ marginBottom:6 }}>
        <div style={{ fontFamily:disp, fontWeight:900, fontSize:26, color:C.text }}>My Listings</div>
        <div style={{ fontSize:11, color:C.dim, fontFamily:mono, marginTop:4 }}>Everything you're selling, and where it's posted.</div>
      </div>

      {/* Active / Sold toggle */}
      <div style={{ display:"flex", background:C.card2, borderRadius:22, padding:4, gap:3, margin:"18px 0 20px", width:"fit-content" }}>
        {[["active",`Active (${active.length})`],["sold",`Sold (${sold.length})`]].map(([v,l])=>(
          <button key={v} onClick={()=>setTab(v)} style={{ background:tab===v?`linear-gradient(135deg,${C.accent},${C.cyan})`:"none", border:"none", borderRadius:18, padding:"8px 20px", fontSize:12, fontFamily:mono, color:tab===v?"#fff":C.muted, cursor:"pointer", fontWeight:tab===v?600:400 }}>{l}</button>
        ))}
      </div>

      {shown.length===0 && (
        <div style={{ textAlign:"center", padding:"70px 0", color:C.muted, fontFamily:mono, fontSize:13 }}>
          <div style={{ fontSize:36, marginBottom:12, opacity:0.3 }}>{tab==="sold"?"💰":"📦"}</div>
          {tab==="sold" ? "Nothing sold yet — keep listing!" : "No active listings. Tap + to add your first item."}
        </div>
      )}

      {shown.map(l=>(
        <div key={l.id} onClick={()=>onListingClick(l)} style={{ cursor:"pointer", background:C.card, border:`1px solid ${l.status==="sold"?C.green+"22":C.border}`, borderRadius:22, overflow:"hidden", marginBottom:16 }}>
          <div style={{ position:"relative" }}>
            <img src={l.img} alt="" style={{ width:"100%", height:200, objectFit:"cover", display:"block" }}/>
            <div style={{ position:"absolute", inset:0, background:"linear-gradient(transparent 45%,rgba(5,9,26,0.92))" }}/>
            <div style={{ position:"absolute", top:12, left:12, display:"flex", gap:6 }}>
              <Tag color={l.status==="sold"?C.green:C.amber}>{l.status==="sold"?"Sold":"Active"}</Tag>
            </div>
            <div style={{ position:"absolute", bottom:14, left:16, right:16, display:"flex", justifyContent:"space-between", alignItems:"flex-end" }}>
              <div style={{ fontFamily:disp, fontWeight:800, fontSize:17, color:"#fff", lineHeight:1.25, flex:1, marginRight:12 }}>{l.title}</div>
              <div style={{ fontFamily:disp, fontWeight:900, fontSize:24, color:l.status==="sold"?C.green:C.accentB, flexShrink:0 }}>${l.price}</div>
            </div>
          </div>
          <div style={{ padding:"12px 16px" }}>
            {/* Where it's posted */}
            <div style={{ display:"flex", gap:8, marginBottom:8 }}>
              <span style={{ fontSize:10, color:C.dim, fontFamily:mono }}>Posted to:</span>
              <span style={{ fontSize:14 }}>🛒</span>
              <span style={{ fontSize:14 }}>📘</span>
              <span style={{ fontSize:14 }}>🟠</span>
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
              <div style={{ fontSize:11, color:C.dim, fontFamily:mono }}>You keep ${l.payout||l.price} · {l.daysAgo===0?"listed today":`${l.daysAgo}d ago`}</div>
              <div style={{ fontSize:10, color:C.muted, fontFamily:mono }}>{l.views||0} views</div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Profile Tab ──────────────────────────────────────────────────────────────
function ProfileTab({ user, onSignOut, listings, toast, onUpdateUser, account, onShowUpgrade }) {
  const [editing,    setEditing]    = useState(false);
  const [editName,   setEditName]   = useState(user.name);
  const [editEmail,  setEditEmail]  = useState(user.email);
  const [showPayout, setShowPayout] = useState(false);
  const [payoutEmail,setPayoutEmail]= useState("");
  const [payoutSent, setPayoutSent] = useState(false);
  const [notifs,     setNotifs]     = useState({ offers:true, messages:true, sales:true });

  const sold   = listings.filter(l=>l.mine&&l.status==="sold");
  const active = listings.filter(l=>l.mine&&l.status==="active");
  const earned = sold.reduce((s,l)=>s+(l.payout||0), 0);

  const save = () => { onUpdateUser({ name:editName, email:editEmail }); setEditing(false); toast("Profile updated ✓"); };

  const Toggle = ({ on, onChange }) => (
    <button onClick={onChange} style={{ background:on?`linear-gradient(135deg,${C.accent},${C.cyan})`:C.card2, border:`1px solid ${on?"transparent":C.border}`, borderRadius:26, width:48, height:28, cursor:"pointer", position:"relative", transition:"all .22s", flexShrink:0 }}>
      <div style={{ width:20, height:20, borderRadius:"50%", background:"#fff", position:"absolute", top:3, left:on?24:4, transition:"left .22s", boxShadow:"0 2px 6px #0008" }}/>
    </button>
  );

  return (
    <div style={{ padding:"20px 20px 100px" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:24 }}>
        <div style={{ fontFamily:disp, fontWeight:900, fontSize:26, color:C.text }}>Profile</div>
        <button onClick={()=>setEditing(!editing)} style={{ background:editing?`${C.accent}18`:C.card2, border:`1px solid ${editing?C.borderB:C.border}`, borderRadius:12, padding:"8px 18px", color:editing?C.accentB:C.dim, fontFamily:mono, fontSize:11, cursor:"pointer" }}>
          {editing?"Cancel":"Edit"}
        </button>
      </div>

      <GCard style={{ padding:"18px 18px", marginBottom:18, display:"flex", alignItems:"center", gap:18 }}>
        <Avatar name={user.name} size={66}/>
        <div style={{ flex:1, minWidth:0 }}>
          {editing ? (
            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              <input style={inpStyle} value={editName}  onChange={e=>setEditName(e.target.value)}  placeholder="Name"/>
              <input style={inpStyle} value={editEmail} onChange={e=>setEditEmail(e.target.value)} placeholder="Email"/>
              <BtnPrimary onClick={save} style={{ padding:"11px 0", fontSize:13 }}>Save Changes</BtnPrimary>
            </div>
          ) : (
            <>
              <div style={{ fontFamily:disp, fontWeight:900, fontSize:22, color:C.text }}>{user.name}</div>
              <div style={{ fontSize:12, color:C.dim, marginTop:4, fontFamily:mono }}>{user.email}</div>
              <div style={{ marginTop:10 }}><Tag color={C.green}>● Verified Seller</Tag></div>
            </>
          )}
        </div>
      </GCard>

      <div style={{ display:"flex", gap:10, marginBottom:18 }}>
        <Stat value={"$"+earned.toFixed(0)} label="Earned" color={C.green}/>
        <Stat value={sold.length}            label="Sold"/>
        <Stat value={active.length}          label="Active" color={C.cyan}/>
      </div>

      {earned>0 && (
        <button onClick={()=>setShowPayout(true)} style={{ background:`${C.green}12`, color:C.green, border:`1px solid ${C.green}35`, borderRadius:18, padding:"16px 0", width:"100%", fontFamily:disp, fontWeight:700, fontSize:14, cursor:"pointer", marginBottom:16 }}>
          💸  Request Payout · ${earned.toFixed(2)}
        </button>
      )}

      {/* Plan card */}
      <div style={{ background:account?.plan==="premium"?`linear-gradient(135deg,${C.accent}18,${C.cyan}0A)`:C.card2, border:`1px solid ${account?.plan==="premium"?C.accentB+"44":C.border}`, borderRadius:18, padding:"16px 18px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
        <div>
          <div style={{ fontFamily:disp, fontWeight:800, fontSize:15, color:C.text, marginBottom:4 }}>
            {account?.plan==="premium" ? "⚡ Premium Plan" : "Free Plan"}
          </div>
          <div style={{ fontSize:11, color:C.dim, fontFamily:mono }}>
            {account?.plan==="premium"
              ? `${Math.round(PLAN_PREMIUM_CUT*100)}% fee · unlimited listings`
              : `${Math.round(PLAN_FREE_CUT*100)}% fee · ${FREE_UPLOAD_LIMIT} listings/mo`}
          </div>
        </div>
        {account?.plan==="premium"
          ? <Tag color={C.green}>Active</Tag>
          : <button onClick={onShowUpgrade} style={{ background:`linear-gradient(135deg,${C.accent},${C.cyan})`, color:"#fff", border:"none", borderRadius:12, padding:"8px 18px", fontFamily:disp, fontWeight:700, fontSize:12, cursor:"pointer", boxShadow:`0 4px 16px rgba(59,130,246,0.35)` }}>Upgrade ⚡</button>
        }
      </div>

      {/* Selling network */}
      <GCard style={{ padding:"16px 18px", marginBottom:14 }}>
        <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.8, marginBottom:14, fontFamily:mono }}>Selling Network</div>
        {[["🛒","eBay","snapsell_official"],["📘","Facebook Marketplace","SnapSell Resale"],["🟠","OfferUp","snapsell_resale"]].map(([icon,name,handle])=>(
          <div key={name} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 0", borderBottom:`1px solid ${C.border}` }}>
            <div style={{ display:"flex", alignItems:"center", gap:12 }}>
              <span style={{ fontSize:20 }}>{icon}</span>
              <div>
                <div style={{ fontSize:13, fontWeight:600, color:C.text, fontFamily:disp }}>{name}</div>
                <div style={{ fontSize:10, color:C.muted, fontFamily:mono, marginTop:2 }}>@{handle}</div>
              </div>
            </div>
            <Tag color={C.green}>Active</Tag>
          </div>
        ))}
        <div style={{ fontSize:10, color:C.muted, lineHeight:1.8, fontFamily:mono, marginTop:12 }}>
          SnapSell posts your items across all platforms from our verified seller accounts. You never manage listings yourself.
        </div>
      </GCard>

      {/* Notifications prefs */}
      <GCard style={{ padding:"16px 18px", marginBottom:14 }}>
        <div style={{ fontSize:9, color:C.muted, textTransform:"uppercase", letterSpacing:1.8, marginBottom:14, fontFamily:mono }}>Notifications</div>
        {[["offers","New offers"],["messages","New messages"],["sales","Sale alerts"]].map(([k,label])=>(
          <div key={k} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"12px 0", borderBottom:`1px solid ${C.border}` }}>
            <span style={{ fontSize:13, fontFamily:mono, color:C.dim }}>{label}</span>
            <Toggle on={notifs[k]} onChange={()=>setNotifs(n=>({...n,[k]:!n[k]}))}/>
          </div>
        ))}
      </GCard>

      <GCard style={{ overflow:"hidden" }}>
        <button onClick={onSignOut} style={{ background:"none", border:"none", width:"100%", display:"flex", alignItems:"center", gap:14, padding:"16px 18px", cursor:"pointer" }}>
          <span style={{ fontSize:18 }}>🚪</span>
          <span style={{ fontSize:13, color:C.red, fontFamily:mono }}>Sign Out</span>
        </button>
      </GCard>

      {showPayout && (
        <Modal title="Request Payout" onClose={()=>{setShowPayout(false);setPayoutSent(false);}}>
          {payoutSent ? (
            <div style={{ textAlign:"center", padding:"28px 0" }}>
              <div style={{ fontSize:48, marginBottom:14 }}>💸</div>
              <div style={{ fontFamily:disp, fontWeight:900, fontSize:20, color:C.green }}>Payout Requested!</div>
              <div style={{ fontSize:12, color:C.dim, fontFamily:mono, marginTop:8 }}>Funds arrive within 2 business days.</div>
            </div>
          ) : (
            <>
              <div style={{ fontFamily:disp, fontWeight:900, fontSize:48, color:C.green, marginBottom:20, lineHeight:1 }}>${earned.toFixed(2)}</div>
              <div style={{ fontSize:11, color:C.dim, fontFamily:mono, marginBottom:8 }}>Send to PayPal</div>
              <input style={{ ...inpStyle, marginBottom:16, textAlign:"center", fontSize:15 }} placeholder="your@paypal.com" value={payoutEmail} onChange={e=>setPayoutEmail(e.target.value)}/>
              <button onClick={()=>{if(payoutEmail.includes("@")){setPayoutSent(true);toast(`$${earned.toFixed(2)} payout requested!`);}}}
                style={{ background:`linear-gradient(135deg,${C.green},${C.cyan})`, color:"#fff", border:"none", borderRadius:16, padding:"17px 0", width:"100%", fontFamily:disp, fontWeight:800, fontSize:15, cursor:"pointer" }}>
                Send Payout →
              </button>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

// ─── Upgrade Modal ────────────────────────────────────────────────────────────
function UpgradeModal({ onClose, onUpgrade, uploadsUsed, isPremium }) {
  const [loading, setLoading] = useState(false);
  const [done,    setDone]    = useState(false);

  const handleUpgrade = async () => {
    setLoading(true);
    await new Promise(r => setTimeout(r, 1400)); // simulate payment
    setDone(true);
    setTimeout(() => { onUpgrade(); onClose(); }, 1200);
  };

  return (
    <Modal onClose={onClose}>
      <div style={{ textAlign:"center", marginBottom:20 }}>
        <div style={{ fontSize:42, marginBottom:10 }}>⚡</div>
        <div style={{ fontFamily:disp, fontWeight:900, fontSize:24, color:C.text, marginBottom:6 }}>
          {done ? "You're Premium!" : isPremium ? "You're on Premium" : "Go Premium"}
        </div>
        {!isPremium && !done && (
          <div style={{ fontSize:12, color:C.dim, fontFamily:mono, lineHeight:1.7 }}>
            {uploadsUsed >= FREE_UPLOAD_LIMIT
              ? `You've hit your ${FREE_UPLOAD_LIMIT} free listings this month.`
              : `${FREE_UPLOAD_LIMIT - uploadsUsed} free listings left this month.`}
          </div>
        )}
      </div>

      {/* Plan comparison */}
      <div style={{ display:"flex", gap:10, marginBottom:20 }}>
        {/* Free */}
        <div style={{ flex:1, background:C.card2, border:`1px solid ${C.border}`, borderRadius:16, padding:"14px 12px" }}>
          <div style={{ fontFamily:disp, fontWeight:800, fontSize:14, color:C.dim, marginBottom:10 }}>Free</div>
          {[
            [`${FREE_UPLOAD_LIMIT} listings/mo`, true],
            [`${Math.round(PLAN_FREE_CUT*100)}% app fee`, true],
            ["Unlimited browsing", true],
            ["Priority posting", false],
          ].map(([t, ok]) => (
            <div key={t} style={{ fontSize:11, color:ok?C.dim:C.muted, fontFamily:mono, marginBottom:7, display:"flex", gap:6, alignItems:"center" }}>
              <span style={{ color:ok?C.green:C.muted }}>{ok?"✓":"✕"}</span> {t}
            </div>
          ))}
        </div>
        {/* Premium */}
        <div style={{ flex:1, background:`linear-gradient(135deg,${C.accent}18,${C.cyan}0A)`, border:`1px solid ${C.accentB}55`, borderRadius:16, padding:"14px 12px", position:"relative" }}>
          <div style={{ position:"absolute", top:-10, right:10 }}>
            <Tag color={C.accentB}>BEST</Tag>
          </div>
          <div style={{ fontFamily:disp, fontWeight:800, fontSize:14, color:C.accentB, marginBottom:10 }}>
            Premium
            <span style={{ fontSize:10, color:C.dim, fontWeight:400, marginLeft:6 }}>$9.99/mo</span>
          </div>
          {[
            ["Unlimited listings", true],
            [`${Math.round(PLAN_PREMIUM_CUT*100)}% app fee`, true],
            ["Unlimited browsing", true],
            ["Priority posting", true],
          ].map(([t, ok]) => (
            <div key={t} style={{ fontSize:11, color:C.text, fontFamily:mono, marginBottom:7, display:"flex", gap:6, alignItems:"center" }}>
              <span style={{ color:C.green }}>✓</span> {t}
            </div>
          ))}
        </div>
      </div>

      {/* Savings example */}
      <div style={{ background:`${C.green}0F`, border:`1px solid ${C.green}25`, borderRadius:14, padding:"12px 14px", marginBottom:18, fontSize:11, color:C.dim, fontFamily:mono, lineHeight:1.8 }}>
        On a <span style={{ color:C.text }}>$100 item</span>: free gets you{" "}
        <span style={{ color:C.red }}>$58.75</span>, premium gets you{" "}
        <span style={{ color:C.green }}>$68.75</span>. Premium pays for itself after 1 sale.
      </div>

      {isPremium ? (
        <div style={{ textAlign:"center", padding:"10px 0" }}>
          <Tag color={C.green}>● Active Premium Member</Tag>
          <div style={{ fontSize:11, color:C.muted, fontFamily:mono, marginTop:10 }}>Renews monthly · Cancel anytime</div>
        </div>
      ) : done ? (
        <div style={{ textAlign:"center", padding:"14px 0" }}>
          <div style={{ fontFamily:disp, fontWeight:800, fontSize:18, color:C.green }}>Welcome to Premium! 🎉</div>
        </div>
      ) : (
        <>
          <BtnPrimary onClick={handleUpgrade} disabled={loading}>
            {loading ? "Processing..." : `Upgrade for $${PREMIUM_PRICE}/mo →`}
          </BtnPrimary>
          <div style={{ textAlign:"center", marginTop:10, fontSize:10, color:C.muted, fontFamily:mono }}>
            Cancel anytime · Billed monthly
          </div>
        </>
      )}
    </Modal>
  );
}

// ─── Auth Screen ──────────────────────────────────────────────────────────────
function AuthScreen({ onAuth }) {
  const [view,     setView]     = useState("login");
  const [name,     setName]     = useState("");
  const [email,    setEmail]    = useState("");
  const [pass,     setPass]     = useState("");
  const [error,    setError]    = useState("");
  const [loading,  setLoading]  = useState(false);

  const submit = async () => {
    setError("");
    if (!email.includes("@"))            return setError("Enter a valid email.");
    if (pass.length < 4)                 return setError("Password must be at least 4 characters.");
    if (view==="signup" && !name.trim()) return setError("Please enter your name.");
    setLoading(true);
    try {
      let user;
      if (view === "signup") {
        user = await firebaseSignUp(email, pass, name);
      } else {
        user = await firebaseSignIn(email, pass);
      }
      onAuth(user);
    } catch(e) {
      setError(e.message);
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight:"100vh", background:C.bg, color:C.text, display:"flex", justifyContent:"center", alignItems:"center", position:"relative", overflow:"hidden" }}>
      <GFonts/>
      <div style={{ position:"absolute", top:"5%",  left:"10%", width:360, height:360, borderRadius:"50%", background:`radial-gradient(${C.accent}22,transparent 70%)`, filter:"blur(60px)", pointerEvents:"none" }}/>
      <div style={{ position:"absolute", bottom:"8%", right:"5%", width:300, height:300, borderRadius:"50%", background:`radial-gradient(${C.cyan}16,transparent 70%)`,   filter:"blur(60px)", pointerEvents:"none" }}/>

      <div style={{ width:"100%", maxWidth:380, padding:"0 24px", position:"relative" }}>
        <div style={{ textAlign:"center", marginBottom:48 }}>
          <div style={{ fontFamily:disp, fontWeight:900, fontSize:56, letterSpacing:-2.5, lineHeight:1 }}>
            SNAP<span style={{ background:`linear-gradient(135deg,${C.accentB},${C.cyan})`, WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>SELL</span>
          </div>
          <div style={{ fontSize:10, color:C.muted, marginTop:10, letterSpacing:4, textTransform:"uppercase", fontFamily:mono }}>snap · price · sell</div>
  
        </div>

        <div style={{ display:"flex", background:C.card, borderRadius:18, padding:4, marginBottom:22, border:`1px solid ${C.border}` }}>
          {[["login","Sign In"],["signup","Sign Up"]].map(([v,l])=>(
            <button key={v} onClick={()=>{setView(v);setError("");}} style={{ flex:1, padding:"12px 0", background:view===v?`linear-gradient(135deg,${C.accent},${C.cyan})`:"none", border:"none", borderRadius:14, color:view===v?"#fff":C.muted, fontFamily:disp, fontWeight:800, fontSize:14, cursor:"pointer", transition:"all .2s", boxShadow:view===v?`0 4px 20px rgba(59,130,246,0.45)`:"none" }}>{l}</button>
          ))}
        </div>

        <div style={{ display:"flex", flexDirection:"column", gap:12, marginBottom:8 }}>
          {view==="signup" && <input style={inpStyle} placeholder="Your name" value={name} onChange={e=>setName(e.target.value)}/>}
          <input style={inpStyle} placeholder="Email address" type="email"    value={email} onChange={e=>{setEmail(e.target.value);setError("");}}/>
          <input style={inpStyle} placeholder="Password"      type="password" value={pass}  onChange={e=>{setPass(e.target.value); setError("");}} onKeyDown={e=>e.key==="Enter"&&submit()}/>
        </div>

        {error && <div style={{ fontSize:12, color:C.red, fontFamily:mono, marginBottom:12, textAlign:"center" }}>{error}</div>}

        <BtnPrimary onClick={submit} disabled={loading} style={{ marginTop:8 }}>
          {loading ? "Please wait..." : view==="login" ? "Sign In →" : "Create Account →"}
        </BtnPrimary>
      </div>
    </div>
  );
}

// ─── Root App ─────────────────────────────────────────────────────────────────
export default function App() {
  const [screen,        setScreen]        = useState("auth");
  const [user,          setUser]          = useState(null);
  const [tab,           setTab]           = useState("home");
  const [listings,      setListings]      = useState(SEED_LISTINGS);
  const [activeListing, setActiveListing] = useState(null);
  const [toastMsg,      setToastMsg]      = useState(null);
  const [showNotifs,    setShowNotifs]    = useState(false);
  const [hasUnreadMsg,  setHasUnreadMsg]  = useState(true);
  const [account,       setAccount]       = useState({ plan:"free", monthlyUploads:0, uploadMonth: getUploadMonth() });
  const [showUpgrade,   setShowUpgrade]   = useState(false);

  const [notifications, setNotifications] = useState([
    { id:1, icon:"💬", text:'sara.sells sent you a message about "Leather Office Chair"', time:"2 min ago", read:false },
    { id:2, icon:"🎯", text:"New offer received on Wooden Coffee Table", time:"1 hr ago", read:false },
    { id:3, icon:"✅", text:"Your listing was posted to all platforms", time:"3 hr ago", read:true  },
  ]);

  const [conversations, setConversations] = useState([
    { seller:"sara.sells", item:"Leather Office Chair", unread:true, messages:[
      { mine:false, text:"Hey, is this still available?" },
      { mine:true,  text:"Yes! Can do pickup anytime." },
      { mine:false, text:"Great, would you take $100?" },
    ]},
  ]);

  const toast         = msg => setToastMsg(msg);
  const unreadNotifs  = notifications.filter(n=>!n.read).length;

  const handleAuth = async (u) => {
    setUser(u);
    setScreen("app");
    if (u.uid && u.idToken) {
      // Load listings + account in parallel
      const [saved, acct] = await Promise.all([
        fsGetListings(u.uid, u.idToken),
        fsGetAccount(u.uid, u.idToken),
      ]);
      if (saved.length > 0) {
        setListings(prev => {
          const seedIds = new Set(SEED_LISTINGS.map(s => s.id));
          const seeds   = prev.filter(l => seedIds.has(l.id));
          return [...saved, ...seeds];
        });
      }
      // Reset monthly count if it's a new month
      if (acct.uploadMonth !== getUploadMonth()) {
        acct.monthlyUploads = 0;
        acct.uploadMonth    = getUploadMonth();
        await fsUpdateAccount(u.uid, u.idToken, acct);
      }
      setAccount(acct);
    }
  };
  const handleSignOut   = () => { setUser(null); setScreen("auth"); setTab("home"); };
  const handleAddListing = async (l) => {
    setListings(prev=>[l,...prev]);
    setNotifications(prev=>[
      { id:Date.now(), icon:"🚀", text:`"${l.title}" posted to all platforms!`, time:"just now", read:false },
      ...prev
    ]);
    toast("Listed! Posting to eBay, Facebook & OfferUp 🚀");
    // Fire the real eBay post via backend (runs in demo mode until keys are set)
    postToNetwork(l).then(r => {
      if (r.success && !r.demo) {
        setNotifications(prev=>[{ id:Date.now()+1, icon:"🛒", text:`"${l.title}" is now live on eBay!`, time:"just now", read:false }, ...prev]);
      }
    });
    if (user?.uid && user?.idToken) {
      // Save listing to Firestore
      await fsSaveListing(user.uid, user.idToken, l);
      // Increment monthly upload count for free users
      if (account.plan === "free") {
        const curMonth  = getUploadMonth();
        const newUploads = (account.uploadMonth === curMonth ? account.monthlyUploads : 0) + 1;
        const newAcct   = { ...account, monthlyUploads: newUploads, uploadMonth: curMonth };
        setAccount(newAcct);
        await fsUpdateAccount(user.uid, user.idToken, newAcct);
      }
    }
  };
  const handleMarkSold = async (id) => {
    setListings(prev=>prev.map(l=>l.id===id?{...l,status:"sold"}:l));
    toast("Marked as sold! 🎉");
    if (user?.uid && user?.idToken) {
      await fsUpdateListingStatus(user.uid, user.idToken, id, "sold");
    }
  };
  const handleDelete = async (id) => {
    setListings(prev=>prev.filter(l=>l.id!==id));
    toast("Listing deleted.");
    if (user?.uid && user?.idToken) {
      await fsDeleteListing(user.uid, user.idToken, id);
    }
  };
  const handleMessage   = listing => {
    const exists = conversations.find(c=>c.seller===listing.seller&&c.item===listing.title);
    if (!exists) setConversations(prev=>[{ seller:listing.seller, item:listing.title, unread:false, messages:[{ mine:false, text:`Hi! Is the ${listing.title} still available?` }] },...prev]);
    setTab("messages");
    toast(`Chat opened with ${listing.seller}`);
  };
  const handleUpdateUser   = updates => setUser(u=>({...u,...updates}));
  const handleMarkNotifRead = id     => setNotifications(prev=>prev.map(n=>n.id===id?{...n,read:true}:n));
  const handleClearAllNotifs = ()    => setNotifications(prev=>prev.map(n=>({...n,read:true})));
  const clearMessageBadge   = ()     => setHasUnreadMsg(false);
  const handleUpgrade = async () => {
    const newAcct = { ...account, plan: "premium" };
    setAccount(newAcct);
    if (user?.uid && user?.idToken) {
      await fsUpdateAccount(user.uid, user.idToken, newAcct);
    }
    toast("Welcome to Premium! ⚡");
  };

  if (screen==="auth") return <AuthScreen onAuth={handleAuth}/>;

  return (
    <div style={{ minHeight:"100vh", background:C.bg, color:C.text, fontFamily:mono }}>
      <GFonts/>
      {toastMsg && <Toast msg={toastMsg} onClose={()=>setToastMsg(null)}/>}

      {/* Top bar */}
      <div style={{ position:"sticky", top:0, zIndex:50, background:"rgba(5,9,26,0.95)", backdropFilter:"blur(24px)", borderBottom:`1px solid ${C.border}`, padding:"13px 20px", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
        <span style={{ fontFamily:disp, fontWeight:900, fontSize:22, letterSpacing:-1 }}>
          SNAP<span style={{ background:`linear-gradient(135deg,${C.accentB},${C.cyan})`, WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>SELL</span>
        </span>
        <div style={{ display:"flex", gap:14, alignItems:"center" }}>
          {/* Bell icon */}
          <button onClick={()=>setShowNotifs(v=>!v)} style={{ background:"none", border:"none", cursor:"pointer", color:C.dim, position:"relative", display:"flex", alignItems:"center", padding:0 }}>
            <BellIco/>
            {unreadNotifs>0 && (
              <div style={{ position:"absolute", top:-4, right:-4, minWidth:16, height:16, background:C.red, borderRadius:8, border:`2px solid ${C.bg}`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:8, color:"#fff", fontFamily:mono, fontWeight:700, padding:"0 3px" }}>
                {unreadNotifs}
              </div>
            )}
          </button>
          {/* Avatar */}
          <div style={{ position:"relative" }}>
            <Avatar name={user?.name} size={34} onClick={()=>setShowNotifs(v=>!v)}/>
            {unreadNotifs>0 && <div style={{ position:"absolute", top:-2, right:-2, width:9, height:9, background:C.red, borderRadius:"50%", border:`2px solid ${C.bg}` }}/>}
          </div>
        </div>
      </div>

      {/* Notifications dropdown */}
      {showNotifs && (
        <NotificationsPanel
          notifications={notifications}
          onClose={()=>setShowNotifs(false)}
          onMarkRead={handleMarkNotifRead}
          onClearAll={handleClearAllNotifs}
        />
      )}

      <div style={{ maxWidth:480, margin:"0 auto", position:"relative" }}>
        {tab==="home"     && <HomeTab user={user} onSell={()=>setTab("sell")} listings={listings} onListingClick={setActiveListing}/>}
        {tab==="sell"     && <SellTab onDone={()=>setTab("home")} onAddListing={handleAddListing} user={user} account={account} onUpgradeNeeded={()=>setShowUpgrade(true)}/>}
        {tab==="reel"     && <ReelTab listings={listings} onListingClick={setActiveListing}/>}
        {tab==="messages" && <MessagesTab conversations={conversations} setConversations={setConversations} clearMessageBadge={clearMessageBadge}/>}
        {tab==="profile"  && <ProfileTab user={user} onSignOut={handleSignOut} listings={listings} toast={toast} onUpdateUser={handleUpdateUser} account={account} onShowUpgrade={()=>setShowUpgrade(true)}/>}
      </div>

      <BottomNav tab={tab} setTab={setTab} onSell={()=>setTab("sell")} unread={hasUnreadMsg && conversations.some(c=>c.unread)}/>

      {activeListing && (
        <ProductDetail listing={activeListing} onBack={()=>setActiveListing(null)} onMarkSold={handleMarkSold} onDelete={handleDelete} onMessage={handleMessage} toast={toast}/>
      )}

      {showUpgrade && (
        <UpgradeModal
          onClose={()=>setShowUpgrade(false)}
          onUpgrade={handleUpgrade}
          uploadsUsed={account.uploadMonth===getUploadMonth()?account.monthlyUploads:0}
          isPremium={account.plan==="premium"}
        />
      )}
    </div>
  );
}
