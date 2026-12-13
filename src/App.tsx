import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { MapContainer, TileLayer, Marker, useMapEvents, ZoomControl, useMap } from "react-leaflet";
import L from "leaflet";
import { authClient, apiFetch } from "./auth";
import { MapPinned, Users, ClipboardList, Plus, UserRound, Crosshair, MapPin, Check, Clock3, Star, Copy, Send, X, LoaderCircle, UserPlus, Navigation, Camera, Trophy, Target, Award, Bell } from "lucide-react";

type User = { id: string; name: string; email?: string };
type Member = { id: string; name: string; role: string; profile_image?: string | null };
type Household = { id: string; name: string; role?: string };
type Mission = { id: string; title: string; description: string; mission_type: string; assigned_to: string | null; assigned_to_users?: string[] | null; location_name: string; latitude: number | null; longitude: number | null; reward_xp: number; reward_mode: "everyone" | "first" | "individual" | "assignee"; is_private: boolean; status: string; due_at: string | null; created_at: string };
type Pin = { lat: number; lng: number };
const pinIcon = (done = false) => L.divIcon({ className: "mission-marker-wrap", html: `<div class="mission-marker ${done ? "done" : ""}"><span>★</span></div>`, iconSize: [32, 40], iconAnchor: [16, 38] });
function decodeVapidKey(value: string) { const padding = "=".repeat((4 - value.length % 4) % 4); const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/"); const raw = window.atob(base64); return Uint8Array.from(raw, c => c.charCodeAt(0)); }

function MapClick({ enabled, onPick }: { enabled: boolean; onPick: (pin: Pin) => void }) {
  useMapEvents({ click(e) { if (enabled) onPick({ lat: e.latlng.lat, lng: e.latlng.lng }); } });
  return null;
}
function LocateButton() {
  const map = useMap();
  useEffect(() => {
    const control = new L.Control({ position: "topleft" });
    control.onAdd = () => {
      const button = L.DomUtil.create("button", "map-control locate-control");
      button.type = "button";
      button.title = "Find my location";
      button.setAttribute("aria-label", "Find my location");
      button.textContent = "◎";
      L.DomEvent.disableClickPropagation(button);
      L.DomEvent.on(button, "click", () => map.locate({ setView: true, maxZoom: 15 }));
      return button;
    };
    control.addTo(map);
    return () => { control.remove(); };
  }, [map]);
  return null;
}
export default function App() {
  const [sessionUser, setSessionUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"signin"|"signup">("signin");
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [household, setHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [crewCode, setCrewCode] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [householdName, setHouseholdName] = useState("The Sharkbait Crew");
  const [missions, setMissions] = useState<Mission[]>([]);
  const [screen, setScreen] = useState<"map"|"missions"|"crew">("map");
  const [dropMode, setDropMode] = useState(false);
  const [showCompletedPins, setShowCompletedPins] = useState(true);
  const [pickedPin, setPickedPin] = useState<Pin | null>(null);
  const [missionTitle, setMissionTitle] = useState("");
  const [missionDescription, setMissionDescription] = useState("");
  const [assignedTo, setAssignedTo] = useState<string[]>([]);
  const [privateMission, setPrivateMission] = useState(false);
  const [rewardXp, setRewardXp] = useState("250");
  const [rewardMode, setRewardMode] = useState<"everyone"|"first"|"individual"|"assignee">("everyone");
  const [xpByUser, setXpByUser] = useState<Record<string, number>>({});
  const [wantedByUser, setWantedByUser] = useState<Record<string, number>>({});
  const [dueAt, setDueAt] = useState("");
  const [toast, setToast] = useState("");
  const [panelOpen, setPanelOpen] = useState(true);
  const [filter, setFilter] = useState<"all"|"mine"|"open">("all");
  const [loadingData, setLoadingData] = useState(false);
  const [showMissionForm, setShowMissionForm] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileImage, setProfileImage] = useState<string | null>(null);
  const [profileStats, setProfileStats] = useState({ missions_completed: 0, xp_earned: 0, missions_created: 0, stars_received: 0, stars_lost: 0 });
  const [pushEnabled, setPushEnabled] = useState(false);

  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(""), 2800); }
  async function loadHousehold() {
    const data = await apiFetch<{ household: Household | null; members: Member[] }>("/api/household");
    setHousehold(data.household); setMembers(data.members || []);
    if (data.household) {
      const m = await apiFetch<{ missions: Mission[]; xpByUser?: Record<string, number>; wantedByUser?: Record<string, number> }>(`/api/missions?householdId=${data.household.id}`);
      setMissions(m.missions || []); setXpByUser(m.xpByUser || {}); setWantedByUser(m.wantedByUser || {});
    }
  }
  useEffect(() => {
    authClient.getSession().then(({ data }) => {
      const u = data?.user;
      if (u) { setSessionUser({ id: u.id, name: u.name || "Player", email: u.email }); }
      setAuthLoading(false);
    }).catch(() => setAuthLoading(false));
  }, []);
  useEffect(() => {
    if (!sessionUser) { setHousehold(null); return; }
    setLoadingData(true); loadHousehold().catch(e => notify(e.message)).finally(() => setLoadingData(false));
  }, [sessionUser?.id]);
  async function submitAuth(e: FormEvent) {
    e.preventDefault(); setBusy(true); setAuthError("");
    try {
      if (authMode === "signup") {
        const result = await authClient.signUp.email({ email, password, name: displayName || "Player" });
        if (result.error) throw new Error(result.error.message || "Could not create account.");
      } else {
        const result = await authClient.signIn.email({ email, password });
        if (result.error) throw new Error(result.error.message || "Incorrect email or password.");
      }
      const { data } = await authClient.getSession();
      if (data?.user) setSessionUser({ id: data.user.id, name: data.user.name || "Player", email: data.user.email });
      else setAuthError("Account created. Please sign in to continue.");
    } catch (e) { setAuthError(e instanceof Error ? e.message : "Authentication failed."); }
    finally { setBusy(false); }
  }
  async function openProfile() {
    setProfileOpen(true);
    setShowStats(false);
    try {
      const data = await apiFetch<{ profile: { display_name: string; profile_image: string | null }; stats: { missions_completed: number; xp_earned: number; missions_created: number; stars_received: number; stars_lost: number } }>("/api/profile");
      setProfileName(data.profile.display_name);
      setProfileImage(data.profile.profile_image);
      setProfileStats(data.stats);
    } catch (e) { notify(e instanceof Error ? e.message : "Could not load profile."); }
  }
  async function signOut() { await authClient.signOut(); setSessionUser(null); setHousehold(null); setMissions([]); }
  async function createHousehold() {
    setBusy(true);
    try { const data = await apiFetch<{ household: Household; members: Member[] }>("/api/household", { method:"POST", body:JSON.stringify({ action:"create", name:householdName, displayName:sessionUser?.name }) }); setHousehold(data.household); setMembers(data.members); await loadHousehold(); }
    catch(e) { notify(e instanceof Error ? e.message : "Could not create crew."); }
    finally { setBusy(false); }
  }
  async function joinHousehold(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const data = await apiFetch<{ household: Household; members: Member[] }>("/api/household", { method:"POST", body:JSON.stringify({ action:"join", code:crewCode, displayName:sessionUser?.name }) }); setHousehold(data.household); setMembers(data.members); await loadHousehold(); }
    catch(e) { notify(e instanceof Error ? e.message : "Could not join crew."); }
    finally { setBusy(false); }
  }
  async function makeInvite() {
    try { const data = await apiFetch<{ code: string }>("/api/household", { method:"POST", body:JSON.stringify({ action:"invite" }) }); setInviteCode(data.code); await navigator.clipboard?.writeText(data.code); notify("CREW CODE COPIED"); }
    catch(e) { notify(e instanceof Error ? e.message : "Could not create invite."); }
  }
  async function changeCrewRole(member: Member) {
    if (!household) return;
    const role = member.role === "parent" ? "member" : "parent";
    try {
      await apiFetch("/api/household", { method: "POST", body: JSON.stringify({ action: "setRole", householdId: household.id, targetUserId: member.id, role }) });
      await loadHousehold();
      notify(role === "parent" ? `${member.name.toUpperCase()} PROMOTED TO CREW LEADER` : `${member.name.toUpperCase()} ROLE UPDATED`);
    } catch (e) { notify(e instanceof Error ? e.message : "Could not update crew role."); }
  }
  async function issueWantedStar(member: Member) {
    if (!household) return;
    const reason = window.prompt(`Issue a wanted star to ${member.name}?`, "Crew leader penalty");
    if (reason === null) return;
    try {
      await apiFetch("/api/wanted", { method: "POST", body: JSON.stringify({ householdId: household.id, targetUserId: member.id, reason }) });
      await loadHousehold();
      notify(`WANTED STAR ISSUED TO ${member.name.toUpperCase()}`);
    } catch (e) { notify(e instanceof Error ? e.message : "Could not issue wanted star."); }
  }
  async function enablePush() {
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) throw new Error("Push notifications are not supported by this browser.");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notification permission was not granted.");
      const config = await apiFetch<{ publicKey: string; configured: boolean }>("/api/push");
      if (!config.configured || !config.publicKey) throw new Error("Push delivery is not configured on the server yet.");
      const registration = await navigator.serviceWorker.register("/sw.js");
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeVapidKey(config.publicKey) as BufferSource });
      await apiFetch("/api/push", { method: "POST", body: JSON.stringify({ action: "subscribe", subscription: subscription.toJSON() }) });
      setPushEnabled(true);
      notify("PUSH NOTIFICATIONS ENABLED");
    } catch (e) { notify(e instanceof Error ? e.message : "Could not enable notifications."); }
  }
  async function saveMission(e: FormEvent) {
    e.preventDefault(); if (!pickedPin || !household) return;
    setBusy(true);
    try {
      const data = await apiFetch<{ mission: Mission }>("/api/missions", { method:"POST", body:JSON.stringify({
        householdId: household.id, title: missionTitle, description: missionDescription,
        assignedTo, isPrivate: privateMission, latitude: pickedPin.lat, longitude: pickedPin.lng,
        locationName: `${pickedPin.lat.toFixed(4)}, ${pickedPin.lng.toFixed(4)}`, rewardXp: Number(rewardXp), rewardMode, dueAt: dueAt || null
      })});
      setMissions(prev => [data.mission, ...prev]); setShowMissionForm(false); setPickedPin(null); setDropMode(false); setMissionTitle(""); setMissionDescription(""); setPrivateMission(false); setAssignedTo([]); setDueAt(""); notify("MISSION DISPATCHED");
    } catch(e) { notify(e instanceof Error ? e.message : "Mission failed."); }
    finally { setBusy(false); }
  }
  async function updateMission(m: Mission) {
    try {
      if (m.status === "failed") { notify("MISSION FAILED · WANTED LEVEL INCREASED"); return; }
      const status = m.status === "completed" ? "available" : "completed";
      const result = await apiFetch<{ mission: { id: string; status: string }; awardedXp?: number }>("/api/missions", { method:"PATCH", body:JSON.stringify({ householdId: household?.id, missionId:m.id, status }) });
      setMissions(prev => prev.map(x => x.id === m.id ? { ...x, status: result.mission.status } : x));
      await loadHousehold();
      notify(status === "completed" ? `QUEST PASSED · +${result.awardedXp || 0} XP` : "MISSION REOPENED");
    } catch(e) { notify(e instanceof Error ? e.message : "Could not update mission."); }
  }
  const activeMissions = useMemo(() => missions.filter(m => filter === "all" || (filter === "open" ? m.status !== "completed" : (m.assigned_to_users?.includes(sessionUser?.id || "") || m.assigned_to === sessionUser?.id))), [missions, filter, sessionUser?.id]);
  const xp = missions.filter(m => m.status === "completed").reduce((sum,m) => sum + m.reward_xp, 0);
  const wanted = Math.min(5, wantedByUser[sessionUser?.id || ""] || 0);
  if (authLoading) return <div className="splash"><div className="brand-mark">VC</div><p>CONNECTING TO VICE CITY...</p></div>;
  if (!sessionUser) return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">VC</div><div className="eyebrow">VICE CITY // HOUSEHOLD NETWORK</div><h1>{authMode === "signin" ? "WELCOME BACK, PLAYER" : "JOIN THE CREW"}</h1><p>One household. One mission board. Zero boring chore charts.</p><form onSubmit={submitAuth}>{authMode === "signup" && <label>PLAYER NAME<input value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="Your in-game name" maxLength={50}/></label>}<label>EMAIL<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="you@example.com"/></label><label>PASSWORD<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} placeholder="At least 8 characters"/></label>{authError && <div className="error-message">{authError}</div>}<button className="primary full" disabled={busy}>{busy?<LoaderCircle className="spin"/>:null}{authMode==="signin"?"SIGN IN":"CREATE ACCOUNT"}</button></form><button className="text-button" onClick={()=>{setAuthMode(authMode==="signin"?"signup":"signin");setAuthError("");}}>{authMode==="signin"?"New to the crew? Create an account":"Already have an account? Sign in"}</button></div></div>;
  if (!household) return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">VC</div><div className="eyebrow">PLAYER CONNECTED</div><h1>BUILD YOUR CREW</h1><p>Create your household HQ or join an existing crew with an invite code.</p><label>HOUSEHOLD NAME<input value={householdName} onChange={e=>setHouseholdName(e.target.value)}/></label><button className="primary full" disabled={busy} onClick={createHousehold}><Plus size={16}/> CREATE HOUSEHOLD</button><div className="or-line"><span>OR JOIN A CREW</span></div><form onSubmit={joinHousehold}><label>INVITE CODE<input value={crewCode} onChange={e=>setCrewCode(e.target.value.toUpperCase())} required placeholder="8-CHARACTER CODE" maxLength={8}/></label><button className="secondary full" disabled={busy}><UserPlus size={16}/> JOIN HOUSEHOLD</button></form><button className="text-button" onClick={signOut}>Sign out</button></div></div>;
  return <div className="app-shell">
    <header className="topbar"><div className="brand"><div className="brand-mark">VC</div><div><b>VICE CITY LIFE</b><small>HOME EDITION // GLOBAL MISSIONS</small></div></div><div className="top-status"><span className="online-dot"/> {household.name.toUpperCase()} <span className="divider-v"/> <span className="wanted">{Array.from({length:5},(_,i)=><span key={i} className={i<wanted?"star on":"star"}>★</span>)}</span></div><button className="avatar" onClick={openProfile} title="Player profile">{members.find(m=>m.id===sessionUser.id)?.profile_image?<img src={members.find(m=>m.id===sessionUser.id)?.profile_image || ""} alt="Profile"/>:<UserRound size={18}/>}</button></header>
    <nav className="nav"><button className={screen==="map"?"active":""} onClick={()=>setScreen("map")}><MapPinned size={16}/> WORLD MAP</button><button className={screen==="missions"?"active":""} onClick={()=>setScreen("missions")}><ClipboardList size={16}/> MISSIONS <span className="nav-count">{missions.filter(m=>m.status!=="completed").length}</span></button><button className={screen==="crew"?"active":""} onClick={()=>setScreen("crew")}><Users size={16}/> CREW ({members.length})</button></nav>
    <main className="main-content">
      {screen==="map" && <><div className="map-heading"><div><div className="eyebrow">OPEN WORLD // LIVE MISSION NETWORK</div><h1>THE WORLD IS YOURS</h1><p>Drop a pin anywhere. Give the crew a mission.</p></div><div className="map-actions"><button className={dropMode?"primary":"secondary"} onClick={()=>{const next=!dropMode;setDropMode(next);setPickedPin(null);if(next)setShowCompletedPins(false);}}><MapPin size={16}/>{dropMode?"CANCEL PIN DROP":"DROP MISSION PIN"}</button><button className="secondary" onClick={()=>setShowCompletedPins(!showCompletedPins)}>{showCompletedPins?"HIDE":"SHOW"} PASSED</button><button className="secondary" onClick={()=>setPanelOpen(!panelOpen)}><ClipboardList size={16}/>{panelOpen?"HIDE":"SHOW"} MISSIONS</button></div></div>
        <div className="map-workspace"><div className="world-map"><MapContainer center={[20,0]} zoom={2} minZoom={2} maxZoom={18} worldCopyJump zoomControl={false} scrollWheelZoom className="leaflet-map"><TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/><ZoomControl position="bottomright"/><LocateButton/><MapClick enabled={dropMode} onPick={pin=>{setPickedPin(pin);setShowMissionForm(true);}}/>{missions.filter(m=>m.latitude!==null&&m.longitude!==null&&(showCompletedPins||m.status!=="completed")).map(m=><Marker key={m.id} position={[m.latitude as number,m.longitude as number]} icon={pinIcon(m.status==="completed")} eventHandlers={{click:()=>notify(`${m.title} · ${m.status.toUpperCase()}`)}}/>)}</MapContainer>{dropMode&&<div className="map-instruction"><MapPin size={16}/> TAP ANYWHERE ON THE MAP TO DROP A MISSION PIN</div>}</div>
        {panelOpen&&<aside className="mission-sidebar"><div className="sidebar-head"><div><div className="eyebrow">YOUR CREW // OBJECTIVES</div><h2>MISSION FEED</h2></div><span className="live-pill">LIVE</span></div><div className="filter-tabs"><button className={filter==="all"?"selected":""} onClick={()=>setFilter("all")}>ALL</button><button className={filter==="mine"?"selected":""} onClick={()=>setFilter("mine")}>ASSIGNED TO ME</button><button className={filter==="open"?"selected":""} onClick={()=>setFilter("open")}>OPEN</button></div><div className="mission-feed">{activeMissions.length===0?<div className="empty-state"><MapPin size={28}/><b>NO ACTIVE MISSIONS</b><p>Drop a pin on the map to create the first one.</p></div>:activeMissions.map(m=><article className={`mission-card ${m.status==="completed"?"complete":""}`} key={m.id}><div className="mission-card-top"><span className="mission-kind">SIDE QUEST</span><span className="xp">+{m.reward_xp} XP · {m.reward_mode === "everyone" ? "ALL" : m.reward_mode === "first" ? "FIRST" : m.reward_mode === "assignee" ? "ASSIGNEE" : "EACH"}</span></div><h3>{m.title}</h3><p>{m.description||"No briefing supplied."}</p><div className="mission-location"><MapPin size={12}/>{m.location_name||"Pinned location"}</div><div className="mission-card-bottom"><span>{m.assigned_to_users?.length ? m.assigned_to_users.map(id=>members.find(x=>x.id===id)?.name||"Crew member").join(", ") : m.assigned_to?members.find(x=>x.id===m.assigned_to)?.name||"Crew member":"EVERYONE"}</span><button className={m.status==="completed"||m.status==="failed"?"secondary tiny":"complete-button"} disabled={m.status==="failed"} onClick={()=>updateMission(m)}>{m.status==="completed"?<><Check size={12}/> PASSED</>:m.status==="failed"?"FAILED":"COMPLETE"}</button></div></article>)}</div></aside>}
        </div><div className="map-footnote"><span><i className="dot pink"/> ACTIVE MISSION</span><span><i className="dot green"/> COMPLETED</span><span><Navigation size={12}/> OPENSTREETMAP WORLD DATA</span></div></>}
      {screen==="missions"&&<><section className="page-heading"><div><div className="eyebrow">TASK FORCE // HOUSEHOLD OBJECTIVES</div><h1>MISSION BOARD</h1><p>Everyday responsibilities. Unusually dramatic presentation.</p></div><button className="primary" onClick={()=>{setScreen("map");setDropMode(true);notify("TAP THE MAP TO PLACE YOUR MISSION");}}><Plus size={16}/> NEW MISSION</button></section><div className="mission-list">{missions.map(m=><article className={`mission-card ${m.status==="completed"?"complete":""}`} key={m.id}><div className="mission-copy"><div className="eyebrow">SIDE QUEST // {m.assigned_to_users?.length ? m.assigned_to_users.map(id=>members.find(x=>x.id===id)?.name||"CREW MEMBER").join(", ") : m.assigned_to?members.find(x=>x.id===m.assigned_to)?.name||"CREW":"EVERYONE"}</div><h3>{m.title}</h3><p>{m.description}</p><small>{m.location_name}</small></div><div className="mission-reward"><b>+{m.reward_xp} XP</b><small>{m.status==="completed"?"MISSION PASSED":m.status==="failed"?"MISSION FAILED":"AVAILABLE"}</small></div><button className={m.status==="completed"||m.status==="failed"?"secondary":"complete-button"} disabled={m.status==="failed"} onClick={()=>updateMission(m)}>{m.status==="completed"?"UNDO":m.status==="failed"?"FAILED":"COMPLETE"}</button></article>)}</div></>}
      {screen==="crew"&&<><section className="page-heading"><div><div className="eyebrow">MULTIPLAYER // HOUSEHOLD ROSTER</div><h1>THE CREW</h1><p>Invite family members and assign missions directly to them.</p></div><button className="primary" onClick={makeInvite}><UserPlus size={16}/> ADD CREW MEMBER</button></section><div className="crew-tools"><button className="secondary" onClick={enablePush}><Bell size={15}/> {pushEnabled ? "NOTIFICATIONS ENABLED" : "ENABLE PUSH NOTIFICATIONS"}</button><small>Allow alerts for new missions, crew promotions and wanted stars.</small></div><div className="crew-grid">{members.map((m,i)=><article className="crew-card" key={m.id}><div className={`pixel-avatar avatar-${i%4}`}>{m.profile_image?<img src={m.profile_image} alt=""/>:<span>{m.name.split(" ").map(x=>x[0]).join("").slice(0,2).toUpperCase()}</span>}</div><b>{m.name}</b><small>{m.role==="parent"?"CREW LEADER":m.role.toUpperCase()}</small><div className="crew-xp">{xpByUser[m.id] || 0} XP</div><div className="crew-wanted">{Array.from({length:5},(_,n)=><span key={n} className={n<(wantedByUser[m.id]||0)?"star on":"star"}>★</span>)}</div>{household.role==="owner" && m.role!=="owner" && <button className="secondary tiny" onClick={()=>changeCrewRole(m)}>{m.role==="parent"?"REMOVE LEADER":"PROMOTE TO LEADER"}</button>}{["owner","parent"].includes(household.role||"") && m.id!==sessionUser.id && <button className="primary tiny" disabled={(wantedByUser[m.id]||0)>=5} onClick={()=>issueWantedStar(m)}>ISSUE WANTED STAR</button>}</article>)}</div>{inviteCode&&<div className="invite-box"><div><div className="eyebrow">CREW INVITATION // SHARE THIS CODE</div><strong>{inviteCode}</strong><p>They create an account, choose Join a Crew and enter this code.</p></div><button className="secondary" onClick={()=>navigator.clipboard?.writeText(inviteCode)}><Copy size={15}/> COPY CODE</button></div>}</>}
    </main>
    <footer><span>VICE CITY LIFE © 2026</span><span>ALL YOUR BASE ARE BELONG TO THE HOUSEHOLD</span><span>BUILD 0.2.0</span></footer>
    {profileOpen&&<div className="modal-backdrop" onClick={()=>setProfileOpen(false)}><section className="profile-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><div className="eyebrow">PLAYER // ACCOUNT</div><h2>{showStats?"PLAYER STATISTICS":"YOUR PROFILE"}</h2></div><button className="icon-button" onClick={()=>setProfileOpen(false)}><X/></button></div>{showStats?<><div className="profile-stats"><div className="profile-stat"><Trophy/><b>{profileStats.xp_earned.toLocaleString()}</b><small>XP EARNED</small></div><div className="profile-stat"><Target/><b>{profileStats.missions_completed}</b><small>MISSIONS COMPLETED</small></div><div className="profile-stat"><Award/><b>{profileStats.missions_created}</b><small>MISSIONS CREATED</small></div><div className="profile-stat"><Star/><b>{profileStats.stars_received}</b><small>WANTED STARS RECEIVED</small></div><div className="profile-stat"><Check/><b>{profileStats.stars_lost}</b><small>WANTED STARS LOST</small></div></div><button className="secondary full" onClick={()=>setShowStats(false)}>BACK TO PROFILE</button></>:<><div className="profile-photo-wrap"><div className="profile-photo">{profileImage?<img src={profileImage} alt="Player avatar"/>:<UserRound size={34}/>}</div><label className="photo-upload"><Camera size={14}/> CHANGE PHOTO<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{const bitmap=await createImageBitmap(file);const scale=Math.min(1,512/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext("2d");if(!ctx)throw new Error("Image editor unavailable");ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();let quality=0.82;let data=canvas.toDataURL("image/jpeg",quality);while(data.length>450000&&quality>0.4){quality-=0.08;data=canvas.toDataURL("image/jpeg",quality);}if(data.length>480000)throw new Error("That image is too detailed to compress. Try a smaller crop.");setProfileImage(data);notify("PROFILE PHOTO READY");}catch(err){notify(err instanceof Error?err.message:"Could not process that image.");}}}/></label></div><label className="profile-label">PLAYER USERNAME<input value={profileName} onChange={e=>setProfileName(e.target.value)} minLength={2} maxLength={30}/></label><button className="primary full" onClick={async()=>{try{const d=await apiFetch<{profile:{display_name:string;profile_image:string|null}}>("/api/profile",{method:"PATCH",body:JSON.stringify({displayName:profileName,profileImage})});setProfileName(d.profile.display_name);setProfileImage(d.profile.profile_image);await loadHousehold();setSessionUser(u=>u?{...u,name:d.profile.display_name}:u);notify("PLAYER PROFILE UPDATED");}catch(e){notify(e instanceof Error?e.message:"Could not save profile.");}}}>SAVE PROFILE</button><button className="secondary full profile-stats-button" onClick={()=>setShowStats(true)}><Trophy size={15}/> VIEW PLAYER STATS</button><button className="text-button" onClick={signOut}>SIGN OUT</button></>}</section></div>}
    {showMissionForm&&pickedPin&&<div className="modal-backdrop" onClick={()=>setShowMissionForm(false)}><form className="mission-modal" onClick={e=>e.stopPropagation()} onSubmit={saveMission}><div className="modal-head"><div><div className="eyebrow">NEW LOCATION // MISSION BRIEFING</div><h2>DISPATCH A MISSION</h2></div><button type="button" className="icon-button" onClick={()=>setShowMissionForm(false)}><X/></button></div><div className="pin-coords"><MapPin size={14}/>{pickedPin.lat.toFixed(5)}, {pickedPin.lng.toFixed(5)}</div><label>MISSION TITLE<input autoFocus value={missionTitle} onChange={e=>setMissionTitle(e.target.value)} required maxLength={100} placeholder="Operation School Run"/></label><label>BRIEFING<textarea value={missionDescription} onChange={e=>setMissionDescription(e.target.value)} rows={3} placeholder="What's the objective?"/></label><div className="form-row"><div className="assignee-field"><span className="field-caption">ASSIGN TO</span><details className="assignee-picker"><summary>{assignedTo.length ? `${assignedTo.length} CREW MEMBER${assignedTo.length===1?"":"S"} SELECTED` : "EVERYONE (DEFAULT)"}</summary><div className="assignee-options"><p>Choose who receives this mission. Leave everyone unchecked to assign it to the whole crew.</p>{members.map(m=><label className="assignee-option" key={m.id}><input type="checkbox" checked={assignedTo.includes(m.id)} onChange={e=>{setAssignedTo(prev=>e.target.checked?[...prev,m.id]:prev.filter(id=>id!==m.id));if(!e.target.checked&&assignedTo.length===1)setPrivateMission(false);}}/><span>{m.name}{m.id===sessionUser.id?" (YOU)":""}</span></label>)}</div></details></div><label>XP REWARD<select value={rewardXp} onChange={e=>setRewardXp(e.target.value)}><option value="100">100 XP</option><option value="250">250 XP</option><option value="500">500 XP</option><option value="750">750 XP</option><option value="1000">1000 XP</option></select></label><label>WHO GETS XP<select value={rewardMode} onChange={e=>setRewardMode(e.target.value as "everyone"|"first"|"individual"|"assignee")}><option value="everyone">Everyone gets XP</option><option value="first">First to complete gets XP</option><option value="individual">Each person gets XP once</option><option value="assignee">The assignee gets the XP</option></select></label></div>{assignedTo.length>0&&<label className="private-mission-toggle"><input type="checkbox" checked={privateMission} onChange={e=>setPrivateMission(e.target.checked)}/><span><b>PRIVATE MISSION</b><small>Only you and the assigned crew member can see this mission.</small></span></label>}<label>DEADLINE (OPTIONAL)<input type="datetime-local" value={dueAt} onChange={e=>setDueAt(e.target.value)}/></label><button className="primary full" disabled={busy}><Send size={15}/> {busy?"DISPATCHING...":"DISPATCH MISSION"}</button></form></div>}
    {toast&&<div className="toast">{toast}</div>}
  </div>;
}