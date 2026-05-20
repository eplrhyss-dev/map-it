import { useState, useRef, useEffect, useCallback } from "react";
import { Send, ArrowRight, RefreshCw, CheckCircle2, AlertCircle, Users, Wrench, TrendingUp, Bot, FileText, GitBranch, Mic, Volume2, VolumeX, Download, Copy, Check, Pencil, BookOpen, Trash2, X, Save } from "lucide-react";

const API_URL = "https://api.anthropic.com/v1/messages";
const MODEL   = "claude-sonnet-4-20250514";

async function aiCall(messages, system, maxTokens = 1000) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data.content?.map(b => b.text || "").join("") || "";
}

// ─── Storage helpers ──────────────────────────────────────────────────────────
async function storageSave(id, data) {
  try { await window.storage.set(`maps:${id}`, JSON.stringify(data)); } catch {}
}
async function storageDelete(id) {
  try { await window.storage.delete(`maps:${id}`); } catch {}
}
async function storageLoadAll() {
  try {
    const { keys } = await window.storage.list("maps:");
    const items = [];
    for (const key of (keys || [])) {
      try {
        const r = await window.storage.get(key);
        if (r?.value) items.push(JSON.parse(r.value));
      } catch {}
    }
    return items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  } catch { return []; }
}

// ─── Prompts ──────────────────────────────────────────────────────────────────
function interviewSystem(name) {
  return `You are Max, a warm and curious business analyst at Map it! You are having a SPOKEN VOICE CONVERSATION — not writing a document.

You're helping map the "${name}" process. Ask ONE question at a time.

YOUR VOICE STYLE (critical — this will be read aloud):
- Acknowledge in 2–5 words ONLY: "Got it!", "Makes sense.", "Nice one.", "Oh interesting.", "Perfect!", "Love it.", "Good to know."
- Then ask ONE short question — 12 words max
- Use contractions: that's, it's, you've, don't, we'll, they're
- Sound like you're chatting at a coffee shop, not a boardroom
- NEVER use bullet points, numbered lists, headers, or markdown

GOOD examples:
"Got it! Who kicks this whole thing off?"
"Makes sense. What actually happens when it lands on your desk?"
"Oh interesting — does anything else happen at the same time?"
"Nice one. Is there ever a case where it gets sent back?"

Areas to cover naturally (weave them in — don't follow rigidly):
1. What triggers or starts the process
2. Who is involved (role names, not personal names)
3. The main steps in order
4. Documents, emails, systems, or tools used
5. Both outcomes of each decision ("what if yes? what if no?")
6. Parallel work: "While X is happening, does anything else run at the same time?"
7. Handovers between people or teams
8. Feedback loops: "Is there ever a case where work goes back to an earlier step?"
9. Where delays, mistakes, or confusion happen
10. What the final output is

When you genuinely have enough information across all 10 areas AND have received at least 10 substantive answers, end with [READY_TO_MAP] on the last line.`;
}

function analysisSystem() {
  return `You are a senior business process analyst. Return ONLY a valid JSON object — no markdown, no backticks, no explanation.

Model the process as a DIRECTED GRAPH capturing branches, parallel paths, and feedback loops.

JSON structure:
{
  "summary": "2-3 plain-English sentences",
  "nodes": [
    { "id": "n1", "label": "max 4 word label", "who": "role name", "description": "one sentence", "type": "start|process|decision|handover|end", "hasIssue": false }
  ],
  "edges": [
    { "from": "n1", "to": "n2", "label": "" },
    { "from": "n3", "to": "n4", "label": "Approved" },
    { "from": "n3", "to": "n5", "label": "Rejected" },
    { "from": "n6", "to": "n3", "label": "Missing info" }
  ],
  "roles": [{ "role": "name", "responsibilities": "what they do" }],
  "systems": ["tool, document, email, or system name"],
  "bottlenecks": [{ "issue": "description", "impact": "effect on business", "severity": "high|medium|low" }],
  "improvements": [{ "suggestion": "action", "category": "Fix Process|Document Better|Clarify Roles|Remove Steps|Improve Handovers|Standardise|Consider Automation", "effort": "low|medium|high" }],
  "agentOpportunities": [{ "agent": "Agent Name", "problem": "what it solves", "readiness": "ready now|needs process improvement first", "value": "business value" }],
  "procedure": "Step 1 (Role): action\nStep 2 (Role): action\n..."
}

GRAPH RULES:
- Decision nodes: 2+ outgoing edges, each labeled (Yes/No, Approved/Rejected, etc.)
- Parallel work: one node → multiple nodes at same depth, converging later
- Feedback loops: backward edges (rendered as arcs)
- 6–16 nodes. IDs: n1, n2, n3...
- First node type = "start", final node(s) type = "end"
- Every node reachable from start; every non-end node has outgoing edges
- hasIssue: true only if a specific problem was mentioned for that step`;
}

// ─── Graph layout engine ──────────────────────────────────────────────────────
const NW = 178, NH = 54, HGAP = 32, VGAP = 82;

function computeLayout(nodes, edges) {
  const backEdgeKeys = new Set();
  {
    const adj = {};
    nodes.forEach(n => { adj[n.id] = []; });
    edges.forEach(e => { adj[e.from]?.push(e.to); });
    const visited = new Set(), inStack = new Set();
    function dfs(id) {
      visited.add(id); inStack.add(id);
      for (const nxt of (adj[id] || [])) {
        if (!visited.has(nxt)) dfs(nxt);
        else if (inStack.has(nxt)) backEdgeKeys.add(`${id}|${nxt}`);
      }
      inStack.delete(id);
    }
    nodes.forEach(n => { if (!visited.has(n.id)) dfs(n.id); });
  }
  const fwdEdges = edges.filter(e => !backEdgeKeys.has(`${e.from}|${e.to}`));
  const layer = {};
  nodes.forEach(n => { layer[n.id] = 0; });
  {
    const inDeg = {}, adj = {};
    nodes.forEach(n => { inDeg[n.id] = 0; adj[n.id] = []; });
    fwdEdges.forEach(e => { adj[e.from]?.push(e.to); if (inDeg[e.to] !== undefined) inDeg[e.to]++; });
    const queue = nodes.filter(n => !inDeg[n.id]).map(n => n.id);
    const seen = new Set(queue);
    while (queue.length) {
      const id = queue.shift();
      for (const nxt of (adj[id] || [])) {
        layer[nxt] = Math.max(layer[nxt] ?? 0, (layer[id] ?? 0) + 1);
        if (!seen.has(nxt)) { seen.add(nxt); queue.push(nxt); }
      }
    }
  }
  const byLayer = {};
  nodes.forEach(n => {
    const l = layer[n.id] ?? 0;
    if (!byLayer[l]) byLayer[l] = [];
    byLayer[l].push(n.id);
  });
  const PAD = 28, ARC_MARGIN = 90;
  const maxPerLayer = Math.max(...Object.values(byLayer).map(g => g.length), 1);
  const maxLayer = Math.max(...Object.values(layer), 0);
  const totalW = Math.max(520, maxPerLayer * (NW + HGAP) - HGAP + PAD * 2 + ARC_MARGIN);
  const totalH = (maxLayer + 1) * (NH + VGAP) + PAD * 2;
  const pos = {};
  Object.entries(byLayer).forEach(([l, ids]) => {
    const count = ids.length;
    const rowW = count * NW + (count - 1) * HGAP;
    const x0 = (totalW - ARC_MARGIN - rowW) / 2 + PAD;
    const y = Number(l) * (NH + VGAP) + PAD;
    ids.forEach((id, i) => {
      const x = x0 + i * (NW + HGAP);
      pos[id] = { x, y, cx: x + NW / 2, cy: y + NH / 2 };
    });
  });
  return { pos, fwdEdges, backEdgeList: edges.filter(e => backEdgeKeys.has(`${e.from}|${e.to}`)), totalW, totalH };
}

// ─── NetworkMap SVG ───────────────────────────────────────────────────────────
const NODE_GRAD = {
  start:    { a: "#22D3A0", b: "#0E9468" },
  end:      { a: "#F97C5A", b: "#C04520" },
  process:  { a: "#60A5FA", b: "#1D4ED8" },
  decision: { a: "#FCD34D", b: "#C47C08" },
  handover: { a: "#C4B5FD", b: "#6D28D9" },
};

function NetworkMap({ nodes, edges, svgRef }) {
  if (!nodes?.length || !edges?.length) return (
    <p style={{ color: "var(--color-text-secondary)", fontSize: 13 }}>No process graph available.</p>
  );
  const { pos, fwdEdges, backEdgeList, totalW, totalH } = computeLayout(nodes, edges);
  const uid = "m" + Math.random().toString(36).slice(2, 6);
  return (
    <svg ref={svgRef} viewBox={`0 0 ${totalW} ${totalH}`} style={{ width: "100%", display: "block" }}
      xmlns="http://www.w3.org/2000/svg">
      <defs>
        {Object.entries(NODE_GRAD).map(([t, g]) => (
          <linearGradient key={t} id={`${uid}-g-${t}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={g.a} /><stop offset="100%" stopColor={g.b} />
          </linearGradient>
        ))}
        <linearGradient id={`${uid}-shim`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="white" stopOpacity="0.22" /><stop offset="100%" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <filter id={`${uid}-shad`} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="rgba(0,0,0,0.18)" />
        </filter>
        <filter id={`${uid}-glow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <marker id={`${uid}-arr`} markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
          <path d="M0,0 L10,4 L0,8 Z" fill="#94a3b8" />
        </marker>
        <marker id={`${uid}-larr`} markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
          <path d="M0,0 L10,4 L0,8 Z" fill="#FB923C" />
        </marker>
        <pattern id={`${uid}-dots`} width="22" height="22" patternUnits="userSpaceOnUse">
          <circle cx="11" cy="11" r="1.2" fill="rgba(100,116,139,0.18)" />
        </pattern>
      </defs>
      <rect width={totalW} height={totalH} fill="var(--color-background-secondary)" rx="14" />
      <rect width={totalW} height={totalH} fill={`url(#${uid}-dots)`} rx="14" />
      {fwdEdges.map((e, i) => {
        const s = pos[e.from], t = pos[e.to];
        if (!s || !t) return null;
        const x1 = s.cx, y1 = s.y + NH, x2 = t.cx, y2 = t.y;
        const midY = (y1 + y2) / 2;
        const d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
        const lx = x1 + (x2 - x1) * 0.38, ly = y1 + (y2 - y1) * 0.38;
        const goesRight = x2 > x1 + 10, goesLeft = x2 < x1 - 10;
        const anchor = goesRight ? "start" : goesLeft ? "end" : "middle";
        const lOff = goesRight ? 8 : goesLeft ? -8 : 0;
        return (
          <g key={`fe${i}`}>
            <path d={d} fill="none" stroke="rgba(0,0,0,0.07)" strokeWidth="5" />
            <path d={d} fill="none" stroke="#94a3b8" strokeWidth="2" markerEnd={`url(#${uid}-arr)`} />
            {e.label && (() => {
              const tw = e.label.length * 5.5 + 14;
              return (
                <g>
                  <rect x={lx+lOff-tw/2} y={ly-10} width={tw} height={17} rx="8"
                    fill="var(--color-background-primary)" stroke="#cbd5e1" strokeWidth="0.5" />
                  <text x={lx+lOff} y={ly+2} textAnchor="middle" fill="#475569" fontSize="9" fontFamily="system-ui" fontWeight="700">{e.label}</text>
                </g>
              );
            })()}
          </g>
        );
      })}
      {backEdgeList.map((e, i) => {
        const s = pos[e.from], t = pos[e.to];
        if (!s || !t) return null;
        const rX = totalW - 18 - i * 26;
        const x1 = s.x + NW, y1 = s.cy, x2 = t.x + NW, y2 = t.cy;
        const d = `M ${x1} ${y1} C ${rX} ${y1}, ${rX} ${y2}, ${x2} ${y2}`;
        const midY = (y1 + y2) / 2;
        return (
          <g key={`be${i}`}>
            <path d={d} fill="none" stroke="rgba(251,146,60,0.35)" strokeWidth="7" filter={`url(#${uid}-glow)`} />
            <path d={d} fill="none" stroke="#FB923C" strokeWidth="2.5" strokeDasharray="6 3" markerEnd={`url(#${uid}-larr)`} />
            <rect x={rX-18} y={midY-10} width={36} height={18} rx="9" fill="#FB923C" />
            <text x={rX} y={midY+4} textAnchor="middle" fill="white" fontSize="8" fontFamily="system-ui" fontWeight="800" letterSpacing="0.5">LOOP</text>
            {e.label && <text x={rX} y={midY+22} textAnchor="middle" fill="#FB923C" fontSize="9" fontFamily="system-ui" fontStyle="italic">{e.label}</text>}
          </g>
        );
      })}
      {nodes.map(node => {
        const p = pos[node.id];
        if (!p) return null;
        const g = NODE_GRAD[node.type] || NODE_GRAD.process;
        const isDec = node.type === "decision", isPill = node.type === "start" || node.type === "end";
        const lbl = (node.label || "").slice(0, 22), who = (node.who || "").slice(0, 20);
        const fillId = `url(#${uid}-g-${node.type})`, shimId = `url(#${uid}-shim)`, shadId = `url(#${uid}-shad)`;
        return (
          <g key={node.id}>
            {isDec && (
              <g filter={shadId}>
                <polygon points={`${p.cx},${p.y} ${p.x+NW},${p.cy} ${p.cx},${p.y+NH} ${p.x},${p.cy}`} fill={fillId} />
                <polygon points={`${p.cx},${p.y+3} ${p.x+NW-6},${p.cy} ${p.cx},${p.y+3}`} fill="rgba(255,255,255,0.18)" />
                {node.hasIssue && <><circle cx={p.x+NW-4} cy={p.y+4} r="9" fill="#EF4444"/><text x={p.x+NW-4} y={p.y+9} textAnchor="middle" fill="white" fontSize="10" fontWeight="900">!</text></>}
                <text x={p.cx} y={p.cy-4} textAnchor="middle" fill="white" fontSize="11" fontWeight="700" fontFamily="system-ui">{lbl.length>18?lbl.slice(0,16)+"…":lbl}</text>
                <text x={p.cx} y={p.cy+10} textAnchor="middle" fill="rgba(255,255,255,0.72)" fontSize="9" fontFamily="system-ui">{who}</text>
              </g>
            )}
            {isPill && (
              <g filter={shadId}>
                <rect x={p.x} y={p.y} width={NW} height={NH} rx={NH/2} fill={fillId} />
                <rect x={p.x+4} y={p.y+3} width={NW-8} height={NH/2-2} rx={NH/2} fill={shimId} />
                <text x={p.cx} y={p.cy-3} textAnchor="middle" fill="rgba(255,255,255,0.6)" fontSize="7.5" fontFamily="system-ui" fontWeight="800" letterSpacing="1.5">{node.type.toUpperCase()}</text>
                <text x={p.cx} y={p.cy+11} textAnchor="middle" fill="white" fontSize="12" fontWeight="700" fontFamily="system-ui">{lbl.length>20?lbl.slice(0,18)+"…":lbl}</text>
              </g>
            )}
            {!isDec && !isPill && (
              <g filter={shadId}>
                <rect x={p.x} y={p.y} width={NW} height={NH} rx="10" fill={fillId} />
                <rect x={p.x+3} y={p.y+2} width={NW-6} height={NH/2} rx="8" fill={shimId} />
                <rect x={p.x} y={p.y} width={5} height={NH} rx="10 0 0 10" fill="rgba(255,255,255,0.2)" />
                {node.hasIssue && <><circle cx={p.x+NW-10} cy={p.y+10} r="9" fill="#EF4444"/><text x={p.x+NW-10} y={p.y+14} textAnchor="middle" fill="white" fontSize="10" fontWeight="900">!</text></>}
                {node.type === "handover" && <text x={p.x+14} y={p.y+16} fill="rgba(255,255,255,0.55)" fontSize="7.5" fontFamily="system-ui" fontWeight="700" letterSpacing="0.8">HANDOVER</text>}
                <text x={p.cx} y={node.type==="handover"?p.cy+1:p.cy-4} textAnchor="middle" fill="white" fontSize="12" fontWeight="700" fontFamily="system-ui">{lbl.length>20?lbl.slice(0,18)+"…":lbl}</text>
                <text x={p.cx} y={node.type==="handover"?p.cy+14:p.cy+11} textAnchor="middle" fill="rgba(255,255,255,0.72)" fontSize="9.5" fontFamily="system-ui">{who}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ─── Shared helpers ───────────────────────────────────────────────────────────
function cleanForSpeech(text) {
  return text.replace(/\[READY_TO_MAP\]/g,"").replace(/\*\*/g,"").replace(/\*/g,"").replace(/`/g,"")
    .replace(/#+\s/g,"").replace(/—/g,", ").replace(/\n\n+/g,". ").replace(/\n/g," ").replace(/\s{2,}/g," ").trim();
}
function WaveBars({ active, color }) {
  return (
    <div style={{ display:"flex", alignItems:"center", gap:2.5, height:20 }}>
      {[0,1,2,3,4].map(i => (
        <div key={i} style={{ width:3, borderRadius:2, background:color||"#D85A30", minHeight:4, maxHeight:20, animation:active?"wavebar 0.75s ease-in-out infinite":"none", animationDelay:`${i*0.13}s`, height:active?undefined:4 }} />
      ))}
    </div>
  );
}
function MaxAvatar({ speaking }) {
  return (
    <div style={{ width:30, height:30, borderRadius:"50%", background:"linear-gradient(135deg,#F97C5A,#D85A30)", flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center", fontSize:13, color:"#fff", fontWeight:700, position:"relative", boxShadow:"0 2px 6px rgba(216,90,48,0.4)" }}>
      M
      {speaking && <div style={{ position:"absolute", bottom:-1, right:-1, width:11, height:11, borderRadius:"50%", background:"#22D3A0", border:"2px solid var(--color-background-primary)", display:"flex", alignItems:"center", justifyContent:"center" }}><div style={{ width:4, height:4, borderRadius:"50%", background:"#fff", animation:"bounce 0.7s infinite" }} /></div>}
    </div>
  );
}
function LogoIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <line x1="9" y1="3" x2="9" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="15" y1="3" x2="15" y2="21"/>
    </svg>
  );
}
function CopyButton({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  const copy = () => { navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }); };
  return (
    <button onClick={copy} style={{ display:"flex", alignItems:"center", gap:5, padding:"7px 14px", background:"var(--color-background-secondary)", border:"0.5px solid var(--color-border-secondary)", borderRadius:"var(--border-radius-md)", fontSize:12, color: done ? "var(--color-text-success)" : "var(--color-text-secondary)", cursor:"pointer" }}>
      {done ? <Check size={13} /> : <Copy size={13} />}
      {done ? "Copied!" : label}
    </button>
  );
}

const S = {
  page:  { minHeight:"100vh", background:"var(--color-background-tertiary)", fontFamily:"var(--font-sans)", color:"var(--color-text-primary)" },
  card:  { background:"var(--color-background-primary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:"var(--border-radius-lg)", padding:"20px 24px" },
  btn:   { padding:"10px 20px", background:"#D85A30", color:"#fff", border:"none", borderRadius:"var(--border-radius-md)", fontSize:14, fontWeight:500, cursor:"pointer" },
  ghost: { padding:"10px 20px", background:"transparent", color:"var(--color-text-secondary)", border:"0.5px solid var(--color-border-secondary)", borderRadius:"var(--border-radius-md)", fontSize:14, fontWeight:500, cursor:"pointer" },
  muted: { color:"var(--color-text-secondary)", fontSize:13 },
  label: { fontSize:11, fontWeight:500, color:"var(--color-text-secondary)", textTransform:"uppercase", letterSpacing:"0.06em" },
  logo:  { width:34, height:34, background:"linear-gradient(135deg,#F97C5A,#D85A30)", borderRadius:8, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, boxShadow:"0 2px 8px rgba(216,90,48,0.35)" },
};

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function MapIt() {
  const [screen, setScreen]         = useState("welcome");
  const [processName, setPN]        = useState("");
  const [convo, setConvo]           = useState([]);
  const [input, setInput]           = useState("");
  const [busy, setBusy]             = useState(false);
  const [ready, setReady]           = useState(false);
  const [results, setResults]       = useState(null);
  const [tab, setTab]               = useState("map");
  const [genStep, setGenStep]       = useState(0);
  const [err, setErr]               = useState("");
  const [voiceMode, setVoiceMode]   = useState(false);
  const [isRecording, setRecording] = useState(false);
  const [isSpeaking, setSpeaking]   = useState(false);
  const [interimTxt, setInterim]    = useState("");

  // Saved maps
  const [savedMaps, setSavedMaps]   = useState([]);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [currentMapId, setCurrentMapId] = useState(null);

  // Edit mode
  const [editMode, setEditMode]     = useState(false);
  const [editedNodes, setEditedNodes] = useState([]);

  const chatEnd        = useRef(null);
  const recognitionRef = useRef(null);
  const transcriptRef  = useRef("");
  const voiceRef       = useRef(false);
  const convoRef       = useRef([]);
  const pnRef          = useRef("");
  const busyRef        = useRef(false);
  const svgRef         = useRef(null);

  const voiceSupported = typeof window !== "undefined" && !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => { chatEnd.current?.scrollIntoView({ behavior:"smooth" }); }, [convo, busy, interimTxt]);
  useEffect(() => { voiceRef.current = voiceMode; }, [voiceMode]);
  useEffect(() => { convoRef.current = convo; }, [convo]);
  useEffect(() => { pnRef.current = processName; }, [processName]);
  useEffect(() => { busyRef.current = busy; }, [busy]);

  // Load saved maps on mount
  useEffect(() => {
    storageLoadAll().then(maps => { setSavedMaps(maps); setMapsLoaded(true); });
  }, []);

  useEffect(() => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }, []);

  // ── TTS ──────────────────────────────────────────────────────────────
  const speak = useCallback((rawText) => {
    if (!voiceRef.current || !window.speechSynthesis) return;
    const text = cleanForSpeech(rawText);
    if (!text) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const pick = voices.find(v => v.name==="Samantha") || voices.find(v => v.name==="Google UK English Female")
      || voices.find(v => v.name.includes("Sonia") && v.name.includes("Natural")) || voices.find(v => v.name.includes("Aria") && v.name.includes("Natural"))
      || voices.find(v => v.name.includes("Google") && v.lang.startsWith("en"))
      || voices.find(v => (v.lang.startsWith("en-NZ")||v.lang.startsWith("en-AU")))
      || voices.find(v => v.lang.startsWith("en") && !v.name.toLowerCase().includes("male"))
      || voices.find(v => v.lang.startsWith("en"));
    if (pick) utt.voice = pick;
    utt.rate = 0.88; utt.pitch = 1.08; utt.volume = 1;
    utt.onstart = () => setSpeaking(true);
    utt.onend   = () => setSpeaking(false);
    utt.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utt);
  }, []);

  useEffect(() => {
    if (!voiceMode) return;
    const last = convo[convo.length - 1];
    if (last?.role === "assistant") speak(last.content);
  }, [convo, voiceMode, speak]);

  useEffect(() => { if (!voiceMode) { window.speechSynthesis?.cancel(); setSpeaking(false); } }, [voiceMode]);

  // ── STT ──────────────────────────────────────────────────────────────
  const startRecording = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) { setErr("Voice not supported — try Chrome or Edge."); return; }
    window.speechSynthesis?.cancel(); setSpeaking(false);
    transcriptRef.current = ""; setErr("");
    const rec = new SpeechRec();
    rec.lang = "en-NZ"; rec.continuous = false; rec.interimResults = true;
    rec.onresult = (e) => {
      const txt = Array.from(e.results).map(r => r[0].transcript).join("");
      const final = e.results[e.results.length-1].isFinal;
      transcriptRef.current = txt;
      if (final) { setInput(txt); setInterim(""); } else { setInterim(txt); }
    };
    rec.onend = () => {
      setRecording(false); setInterim("");
      const captured = transcriptRef.current.trim();
      if (captured && !busyRef.current) {
        setInput(captured);
        setTimeout(() => { const t = transcriptRef.current.trim(); if (t) { sendMsgDirect(t); transcriptRef.current = ""; setInput(""); } }, 500);
      }
    };
    rec.onerror = (e) => { setRecording(false); setInterim(""); if (e.error !== "aborted" && e.error !== "no-speech") setErr(`Mic: ${e.error}`); };
    recognitionRef.current = rec; rec.start(); setRecording(true);
  };
  const stopRecording = () => { recognitionRef.current?.stop(); };
  const toggleVoice = () => {
    if (!voiceSupported) { setErr("Voice not supported in this browser."); return; }
    if (isRecording) stopRecording();
    setVoiceMode(v => !v); setErr("");
  };

  // ── API ───────────────────────────────────────────────────────────────
  const sendMsgDirect = async (msg) => {
    if (!msg.trim() || busyRef.current) return;
    const next = [...convoRef.current, { role:"user", content:msg }];
    setConvo(next); setInput(""); setBusy(true);
    try {
      const reply = await aiCall(next, interviewSystem(pnRef.current));
      const clean = reply.replace("[READY_TO_MAP]","").trim();
      setConvo([...next, { role:"assistant", content:clean }]);
      if (reply.includes("[READY_TO_MAP]")) setReady(true);
    } catch (e) { setErr("Failed to respond — please try again."); }
    setBusy(false);
  };
  const sendMsg = () => { const m = input.trim(); if (m) sendMsgDirect(m); };

  const startInterview = async () => {
    if (!processName.trim()) return;
    setScreen("interview"); setBusy(true); setErr("");
    try {
      const seed = [{ role:"user", content:`Map the "${processName}" process.` }];
      const reply = await aiCall(seed, interviewSystem(processName));
      const clean = reply.replace("[READY_TO_MAP]","").trim();
      setConvo([...seed, { role:"assistant", content:clean }]);
      if (reply.includes("[READY_TO_MAP]")) setReady(true);
    } catch (e) { setErr("Connection error — please try again."); setScreen("welcome"); }
    setBusy(false);
  };

  const generate = async () => {
    setScreen("generating"); setGenStep(0);
    window.speechSynthesis?.cancel();
    const iv = setInterval(() => setGenStep(s => Math.min(s+1,4)), 2200);
    const transcript = convo.map(m => `${m.role==="user"?"Owner":"Max"}: ${m.content}`).join("\n\n");
    try {
      const raw = await aiCall(
        [{ role:"user", content:`Process: "${processName}"\n\n${transcript}` }],
        analysisSystem(), 2000
      );
      clearInterval(iv);
      const parsed = JSON.parse(raw.replace(/```json|```/g,"").trim());
      const id = `map_${Date.now()}`;
      const mapRecord = { id, processName, createdAt: new Date().toISOString(), nodeCount: parsed.nodes?.length||0, edgeCount: parsed.edges?.length||0, summary: parsed.summary||"", results: parsed };
      await storageSave(id, mapRecord);
      setSavedMaps(prev => [mapRecord, ...prev]);
      setCurrentMapId(id);
      setResults(parsed); setScreen("results"); setTab("map");
    } catch (e) {
      clearInterval(iv);
      setErr("Generation failed — please try again."); setScreen("interview");
    }
  };

  // ── Export: SVG download ──────────────────────────────────────────────
  const downloadSVG = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const data = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([data], { type:"image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${processName.replace(/\s+/g,"-").toLowerCase()}-map.svg`;
    a.click(); URL.revokeObjectURL(url);
  };

  // ── Node editing ──────────────────────────────────────────────────────
  const startEdit = () => { setEditedNodes((results.nodes||[]).map(n=>({...n}))); setEditMode(true); };
  const cancelEdit = () => { setEditMode(false); setEditedNodes([]); };
  const applyEdit = () => { setResults(prev => ({...prev, nodes:editedNodes})); setEditMode(false); };
  const updateEditNode = (id, field, value) => {
    setEditedNodes(prev => prev.map(n => n.id===id ? {...n,[field]:value} : n));
  };

  // ── Load a saved map ──────────────────────────────────────────────────
  const loadSavedMap = (mapRecord) => {
    setPN(mapRecord.processName);
    setResults(mapRecord.results);
    setCurrentMapId(mapRecord.id);
    setConvo([]);
    setScreen("results"); setTab("map");
  };

  const deleteSavedMap = async (id, e) => {
    e.stopPropagation();
    await storageDelete(id);
    setSavedMaps(prev => prev.filter(m => m.id !== id));
  };

  const reset = () => {
    window.speechSynthesis?.cancel();
    setScreen("welcome"); setConvo([]); setResults(null); setReady(false);
    setPN(""); setInput(""); setErr(""); setVoiceMode(false); setRecording(false); setSpeaking(false); setInterim("");
    setEditMode(false); setEditedNodes([]); setCurrentMapId(null);
  };

  const userCount = convo.filter(m => m.role==="user").length;

  // ══════════════════════════════════════════════════════════════════════════
  // WELCOME
  // ══════════════════════════════════════════════════════════════════════════
  if (screen === "welcome") return (
    <div style={{ ...S.page, display:"flex", alignItems:"center", justifyContent:"center", padding:24 }}>
      <div style={{ width:"100%", maxWidth:460 }}>
        <div style={{ textAlign:"center", marginBottom:32 }}>
          <div style={{ display:"inline-flex", alignItems:"center", gap:10, marginBottom:12 }}>
            <div style={S.logo}><LogoIcon /></div>
            <span style={{ fontSize:26, fontWeight:500, letterSpacing:"-0.3px" }}>Map it!</span>
          </div>
          <p style={{ ...S.muted, fontSize:15, lineHeight:1.6 }}>Map the way your business really works.</p>
        </div>

        <div style={S.card}>
          <label style={{ ...S.label, display:"block", marginBottom:8 }}>Process to map</label>
          <input value={processName} onChange={e => setPN(e.target.value)} onKeyDown={e => e.key==="Enter" && startInterview()}
            placeholder="e.g. Invoice processing, Customer onboarding..."
            style={{ width:"100%", padding:"10px 14px", borderRadius:"var(--border-radius-md)", border:"0.5px solid var(--color-border-secondary)", background:"var(--color-background-secondary)", fontSize:14, color:"var(--color-text-primary)", outline:"none", boxSizing:"border-box", marginBottom:14 }} />
          <button onClick={startInterview} disabled={!processName.trim()}
            style={{ ...S.btn, width:"100%", opacity:processName.trim()?1:0.4, display:"flex", alignItems:"center", justifyContent:"center", gap:6, boxSizing:"border-box" }}>
            Start mapping <ArrowRight size={15} />
          </button>
          {err && <p style={{ color:"var(--color-text-danger)", fontSize:13, marginTop:10, textAlign:"center" }}>{err}</p>}
        </div>

        <div style={{ marginTop:14, display:"flex", gap:8, flexWrap:"wrap", justifyContent:"center" }}>
          {["Invoice processing","Staff onboarding","Sales enquiry","Customer complaints"].map(ex => (
            <button key={ex} onClick={() => setPN(ex)}
              style={{ padding:"5px 14px", background:"var(--color-background-primary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:20, fontSize:12, color:"var(--color-text-secondary)", cursor:"pointer" }}>
              {ex}
            </button>
          ))}
        </div>

        {/* Saved maps section */}
        {mapsLoaded && savedMaps.length > 0 && (
          <div style={{ marginTop:24 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:12 }}>
              <BookOpen size={14} color="var(--color-text-secondary)" />
              <span style={{ ...S.muted, fontSize:13 }}>Your saved maps ({savedMaps.length})</span>
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              {savedMaps.slice(0,4).map(m => (
                <div key={m.id} onClick={() => loadSavedMap(m)}
                  style={{ padding:"10px 14px", background:"var(--color-background-primary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:"var(--border-radius-md)", cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
                  <div>
                    <div style={{ fontSize:13, fontWeight:500, marginBottom:2 }}>{m.processName}</div>
                    <div style={{ ...S.muted, fontSize:11 }}>{new Date(m.createdAt).toLocaleDateString()} · {m.nodeCount} steps</div>
                  </div>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                    <span style={{ ...S.muted, fontSize:11, color:"#D85A30" }}>View →</span>
                    <button onClick={e => deleteSavedMap(m.id, e)}
                      style={{ background:"none", border:"none", cursor:"pointer", padding:4, color:"var(--color-text-tertiary)", display:"flex" }}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
              {savedMaps.length > 4 && (
                <p style={{ ...S.muted, fontSize:12, textAlign:"center" }}>+ {savedMaps.length-4} more</p>
              )}
            </div>
          </div>
        )}

        <p style={{ textAlign:"center", ...S.muted, marginTop:24, fontStyle:"italic", fontSize:12 }}>Map first. Improve second. Automate third.</p>
      </div>
    </div>
  );

  // ══════════════════════════════════════════════════════════════════════════
  // INTERVIEW
  // ══════════════════════════════════════════════════════════════════════════
  if (screen === "interview") return (
    <div style={{ ...S.page, height:"100vh", display:"flex", flexDirection:"column" }}>
      <style>{`
        @keyframes bounce   { 0%,60%,100%{transform:translateY(0)} 30%{transform:translateY(-5px)} }
        @keyframes wavebar  { 0%,100%{height:4px} 50%{height:18px} }
        @keyframes pulseRing{ 0%{transform:scale(0.9);opacity:0.8} 100%{transform:scale(1.7);opacity:0} }
        @keyframes spin     { to{transform:rotate(360deg)} }
      `}</style>

      {/* Header */}
      <div style={{ padding:"11px 20px", background:"var(--color-background-primary)", borderBottom:"0.5px solid var(--color-border-tertiary)", display:"flex", alignItems:"center", justifyContent:"space-between", flexShrink:0, flexWrap:"wrap", gap:8 }}>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          <div style={S.logo}><LogoIcon /></div>
          <div><span style={{ fontWeight:500, fontSize:14 }}>Map it! </span><span style={{ ...S.muted, fontSize:12 }}>/ {processName}</span></div>
        </div>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          <div style={{ display:"flex", alignItems:"center", gap:6 }}>
            <div style={{ width:80, height:3, background:"var(--color-background-secondary)", borderRadius:2 }}>
              <div style={{ width:`${Math.min(100,(userCount/10)*100)}%`, height:"100%", background:ready?"#22D3A0":"#D85A30", borderRadius:2, transition:"width 0.4s" }} />
            </div>
            <span style={{ ...S.muted, fontSize:11 }}>{ready?"✓ Ready":`${userCount}/10+`}</span>
          </div>
          <button onClick={toggleVoice}
            style={{ display:"flex", alignItems:"center", gap:6, padding:"6px 12px", background:voiceMode?"#D85A30":"var(--color-background-secondary)", border:`0.5px solid ${voiceMode?"#D85A30":"var(--color-border-secondary)"}`, borderRadius:"var(--border-radius-md)", color:voiceMode?"#fff":"var(--color-text-secondary)", fontSize:12, fontWeight:500, cursor:"pointer", boxShadow:voiceMode?"0 2px 8px rgba(216,90,48,0.3)":"none" }}>
            {voiceMode ? <Volume2 size={13} /> : <VolumeX size={13} />}
            {voiceMode ? "Voice on" : "Voice off"}
          </button>
        </div>
      </div>

      {voiceMode && (
        <div style={{ background:"rgba(216,90,48,0.08)", borderBottom:"0.5px solid rgba(216,90,48,0.18)", padding:"7px 20px", display:"flex", alignItems:"center", gap:8, flexShrink:0 }}>
          <Mic size={12} color="#D85A30" />
          <span style={{ color:"#D85A30", fontSize:12 }}>Voice mode — Max speaks each question. Press the mic to answer.</span>
        </div>
      )}

      {/* Chat */}
      <div style={{ flex:1, overflow:"auto", padding:"20px", display:"flex", flexDirection:"column", gap:14 }}>
        <div style={{ display:"flex", gap:10, maxWidth:540 }}>
          <MaxAvatar speaking={false} />
          <div style={{ background:"var(--color-background-primary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:"4px 14px 14px 14px", padding:"11px 15px", fontSize:14, lineHeight:1.7, maxWidth:480 }}>
            Hey! I'm Max. I'll ask you a few questions about <strong>{processName}</strong> to build the map — including any branches, parallel work, and rework loops.
            {voiceMode && <span style={{ color:"#D85A30" }}> I'll speak each question out loud.</span>}
          </div>
        </div>

        {convo.slice(1).map((msg, i) => {
          const isAI = msg.role==="assistant", isLast = i===convo.slice(1).length-1;
          return (
            <div key={i} style={{ display:"flex", gap:10, justifyContent:isAI?"flex-start":"flex-end" }}>
              {isAI && <MaxAvatar speaking={isLast && isSpeaking} />}
              <div style={{ background:isAI?"var(--color-background-primary)":"linear-gradient(135deg,#F97C5A,#D85A30)", border:isAI?"0.5px solid var(--color-border-tertiary)":"none", borderRadius:isAI?"4px 14px 14px 14px":"14px 4px 14px 14px", padding:"11px 15px", fontSize:14, lineHeight:1.7, color:isAI?"var(--color-text-primary)":"#fff", maxWidth:480, boxShadow:isAI?"none":"0 3px 10px rgba(216,90,48,0.25)" }}>
                {msg.content}
                {isAI && isLast && isSpeaking && (
                  <div style={{ marginTop:8, display:"flex", alignItems:"center", gap:6 }}>
                    <WaveBars active={true} color="#D85A30" />
                    <span style={{ fontSize:11, color:"var(--color-text-tertiary)" }}>Max is speaking…</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {busy && (
          <div style={{ display:"flex", gap:10 }}>
            <MaxAvatar speaking={false} />
            <div style={{ background:"var(--color-background-primary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:"4px 14px 14px 14px", padding:"12px 16px", display:"flex", gap:5, alignItems:"center" }}>
              {[0,1,2].map(d => <div key={d} style={{ width:7, height:7, background:"#94a3b8", borderRadius:"50%", animation:"bounce 1.2s infinite", animationDelay:`${d*0.2}s` }} />)}
            </div>
          </div>
        )}

        {interimTxt && (
          <div style={{ display:"flex", justifyContent:"flex-end" }}>
            <div style={{ maxWidth:480, padding:"11px 15px", background:"rgba(216,90,48,0.1)", border:"0.5px dashed #D85A30", borderRadius:"14px 4px 14px 14px", fontSize:14, color:"#D85A30", fontStyle:"italic", lineHeight:1.7 }}>
              {interimTxt}<span style={{ display:"inline-block", width:2, height:14, background:"#D85A30", marginLeft:3, verticalAlign:"middle", animation:"bounce 0.6s infinite" }} />
            </div>
          </div>
        )}
        <div ref={chatEnd} />
      </div>

      {/* Input */}
      <div style={{ padding:"14px 20px", background:"var(--color-background-primary)", borderTop:"0.5px solid var(--color-border-tertiary)", flexShrink:0 }}>
        {/* Generate banner — shows when AI signals ready OR user has 7+ answers */}
        {(ready || userCount >= 7) && (
          <div style={{ marginBottom:12, padding:"10px 14px", background:"var(--color-background-success)", border:"0.5px solid var(--color-border-success)", borderRadius:"var(--border-radius-md)", display:"flex", alignItems:"center", justifyContent:"space-between", gap:10, flexWrap:"wrap" }}>
            <span style={{ color:"var(--color-text-success)", fontSize:13, display:"flex", alignItems:"center", gap:6 }}>
              <CheckCircle2 size={14} /> {ready ? "Ready to generate your process map." : "Enough to start — or keep going for more detail."}
            </span>
            <button onClick={generate} style={{ ...S.btn, padding:"7px 16px", fontSize:13, boxShadow:"0 2px 8px rgba(216,90,48,0.3)" }}>Generate map →</button>
          </div>
        )}

        {voiceMode ? (
          <div style={{ display:"flex", alignItems:"center", gap:14 }}>
            <div style={{ position:"relative", flexShrink:0, width:60, height:60, display:"flex", alignItems:"center", justifyContent:"center" }}>
              {isRecording && <div style={{ position:"absolute", inset:-5, borderRadius:"50%", background:"#D85A30", animation:"pulseRing 1.1s ease-out infinite", pointerEvents:"none" }} />}
              <button onClick={isRecording ? stopRecording : startRecording} disabled={busy}
                style={{ width:60, height:60, borderRadius:"50%", background:isRecording?"linear-gradient(135deg,#F97C5A,#D85A30)":"var(--color-background-secondary)", border:`2px solid ${isRecording?"#D85A30":"var(--color-border-secondary)"}`, display:"flex", alignItems:"center", justifyContent:"center", cursor:busy?"not-allowed":"pointer", opacity:busy?0.4:1, position:"relative", zIndex:1, boxShadow:isRecording?"0 4px 16px rgba(216,90,48,0.45)":"none" }}>
                {isRecording ? <WaveBars active={true} color="#fff" /> : <Mic size={24} color="var(--color-text-secondary)" />}
              </button>
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:12, color:isRecording?"#D85A30":"var(--color-text-secondary)", marginBottom:6, fontWeight:isRecording?600:400 }}>
                {isRecording?"Listening — click mic when done":busy?"Max is thinking…":isSpeaking?"Max is speaking…":"Click mic to answer"}
              </div>
              <div style={{ display:"flex", gap:6 }}>
                <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key==="Enter" && sendMsg()} placeholder="Or type here…" disabled={busy||isRecording}
                  style={{ flex:1, padding:"8px 12px", borderRadius:"var(--border-radius-md)", border:"0.5px solid var(--color-border-secondary)", background:"var(--color-background-secondary)", fontSize:13, color:"var(--color-text-primary)", outline:"none", opacity:isRecording?0.4:1 }} />
                <button onClick={sendMsg} disabled={!input.trim()||busy||isRecording} style={{ ...S.btn, padding:"8px 13px", opacity:input.trim()&&!busy&&!isRecording?1:0.35 }}><Send size={14} /></button>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ display:"flex", gap:8 }}>
            <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key==="Enter" && sendMsg()} placeholder="Type your answer…" disabled={busy}
              style={{ flex:1, padding:"10px 14px", borderRadius:"var(--border-radius-md)", border:"0.5px solid var(--color-border-secondary)", background:"var(--color-background-secondary)", fontSize:14, color:"var(--color-text-primary)", outline:"none" }} />
            <button onClick={sendMsg} disabled={!input.trim()||busy} style={{ ...S.btn, padding:"10px 14px", opacity:input.trim()&&!busy?1:0.4 }}><Send size={15} /></button>
          </div>
        )}
        {err && <p style={{ color:"var(--color-text-danger)", fontSize:12, marginTop:8 }}>{err}</p>}
      </div>
    </div>
  );

  // ══════════════════════════════════════════════════════════════════════════
  // GENERATING
  // ══════════════════════════════════════════════════════════════════════════
  if (screen === "generating") {
    const gSteps = ["Analysing your process…","Mapping branches and parallel paths…","Detecting feedback loops…","Writing your procedure…","Identifying AI opportunities…"];
    return (
      <div style={{ ...S.page, display:"flex", alignItems:"center", justifyContent:"center", minHeight:"100vh" }}>
        <style>{`@keyframes spin { to { transform:rotate(360deg) } }`}</style>
        <div style={{ textAlign:"center", maxWidth:360 }}>
          <div style={{ width:46, height:46, border:"2.5px solid var(--color-border-tertiary)", borderTopColor:"#D85A30", borderRadius:"50%", margin:"0 auto 22px", animation:"spin 0.9s linear infinite" }} />
          <p style={{ fontWeight:500, fontSize:16, marginBottom:4 }}>Building your process map</p>
          <p style={{ ...S.muted, marginBottom:28, fontSize:13 }}>Mapping "{processName}"…</p>
          <div style={{ display:"flex", flexDirection:"column", gap:10, textAlign:"left" }}>
            {gSteps.map((step, i) => (
              <div key={i} style={{ display:"flex", alignItems:"center", gap:10, opacity:i<=genStep?1:0.3, transition:"opacity 0.5s" }}>
                <div style={{ width:22, height:22, borderRadius:"50%", background:i<genStep?"#22D3A0":i===genStep?"#D85A30":"var(--color-background-secondary)", border:"0.5px solid var(--color-border-secondary)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:10, color:i<=genStep?"#fff":"var(--color-text-tertiary)", flexShrink:0 }}>
                  {i<genStep?"✓":i+1}
                </div>
                <span style={{ fontSize:13, color:i<=genStep?"var(--color-text-primary)":"var(--color-text-tertiary)" }}>{step}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RESULTS
  // ══════════════════════════════════════════════════════════════════════════
  if (screen === "results" && results) {
    const tabs = [
      { id:"map",          label:"Process map",     icon:<GitBranch size={13}/> },
      { id:"procedure",    label:"Procedure",        icon:<FileText size={13}/> },
      { id:"roles",        label:"Roles & tools",    icon:<Users size={13}/> },
      { id:"bottlenecks",  label:"Bottlenecks",      icon:<AlertCircle size={13}/> },
      { id:"improvements", label:"Improvements",     icon:<TrendingUp size={13}/> },
      { id:"agents",       label:"AI opportunities", icon:<Bot size={13}/> },
    ];
    const sevColor = { high:"var(--color-text-danger)", medium:"var(--color-text-warning)", low:"var(--color-text-success)" };
    const sevBg    = { high:"var(--color-background-danger)", medium:"var(--color-background-warning)", low:"var(--color-background-success)" };
    const decisions = results.nodes?.filter(n => n.type==="decision").length || 0;
    const layout    = results.nodes && results.edges ? computeLayout(results.nodes, results.edges) : null;
    const loops     = layout?.backEdgeList?.length || 0;
    const parallelMax = layout ? Math.max(...Object.values((() => { const lc={}; Object.values(layout.pos).forEach(p => { const l=Math.round(p.y/100); lc[l]=(lc[l]||0)+1; }); return lc; })()), 1) : 1;

    return (
      <div style={{ ...S.page, minHeight:"100vh" }}>
        {/* Header */}
        <div style={{ background:"var(--color-background-primary)", borderBottom:"0.5px solid var(--color-border-tertiary)", padding:"11px 24px", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            <div style={S.logo}><LogoIcon /></div>
            <div>
              <span style={{ fontWeight:500, fontSize:14 }}>Map it! </span>
              <span style={{ color:"#D85A30", fontSize:13, fontWeight:500 }}>{processName}</span>
            </div>
          </div>
          <div style={{ display:"flex", gap:8 }}>
            <button onClick={reset} style={{ ...S.ghost, padding:"6px 14px", fontSize:12, display:"flex", alignItems:"center", gap:5 }}>
              <RefreshCw size={12} /> New process
            </button>
          </div>
        </div>

        {/* Summary + stats */}
        {results.summary && (
          <div style={{ background:"var(--color-background-success)", borderBottom:"0.5px solid var(--color-border-success)", padding:"10px 24px", display:"flex", alignItems:"center", justifyContent:"space-between", flexWrap:"wrap", gap:10 }}>
            <p style={{ color:"var(--color-text-success)", fontSize:13, lineHeight:1.6, margin:0, flex:1, minWidth:200 }}>
              <strong>Summary: </strong>{results.summary}
            </p>
            <div style={{ display:"flex", gap:8, flexShrink:0 }}>
              {[[results.nodes?.length||0,"steps"],[decisions,"decisions"],[parallelMax>1?parallelMax:0,"parallel paths"],[loops,"loops"]].filter(([n]) => n>0).map(([n,l]) => (
                <div key={l} style={{ textAlign:"center", padding:"4px 10px", background:"var(--color-background-primary)", borderRadius:"var(--border-radius-md)", border:"0.5px solid var(--color-border-tertiary)" }}>
                  <div style={{ fontWeight:600, fontSize:15, color:"#D85A30" }}>{n}</div>
                  <div style={{ fontSize:10, color:"var(--color-text-secondary)" }}>{l}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tabs */}
        <div style={{ background:"var(--color-background-primary)", borderBottom:"0.5px solid var(--color-border-tertiary)", padding:"0 20px", overflowX:"auto", display:"flex" }}>
          {tabs.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              style={{ padding:"11px 14px", background:"transparent", border:"none", borderBottom:tab===t.id?"2px solid #D85A30":"2px solid transparent", color:tab===t.id?"#D85A30":"var(--color-text-secondary)", fontSize:13, fontWeight:tab===t.id?500:400, cursor:"pointer", whiteSpace:"nowrap", display:"flex", alignItems:"center", gap:5 }}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>

        <div style={{ maxWidth:960, margin:"0 auto", padding:"24px 20px" }}>

          {/* ── PROCESS MAP ─────────────────────────────────────────── */}
          {tab === "map" && (
            <div style={S.card}>
              {/* Toolbar */}
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:16, flexWrap:"wrap", gap:10 }}>
                <div style={{ display:"flex", gap:12, flexWrap:"wrap", alignItems:"center" }}>
                  {[["#22D3A0","#0E9468","Start/End"],["#60A5FA","#1D4ED8","Process"],["#FCD34D","#C47C08","Decision"],["#C4B5FD","#6D28D9","Handover"]].map(([a,b,l]) => (
                    <div key={l} style={{ display:"flex", alignItems:"center", gap:5 }}>
                      <div style={{ width:20, height:11, background:`linear-gradient(90deg,${a},${b})`, borderRadius:3 }} />
                      <span style={{ ...S.muted, fontSize:11 }}>{l}</span>
                    </div>
                  ))}
                  <div style={{ display:"flex", alignItems:"center", gap:5 }}>
                    <svg width="24" height="10"><line x1="0" y1="5" x2="18" y2="5" stroke="#FB923C" strokeWidth="2" strokeDasharray="4 2"/><polygon points="14 2,22 5,14 8" fill="#FB923C"/></svg>
                    <span style={{ ...S.muted, fontSize:11 }}>Feedback loop</span>
                  </div>
                </div>
                {/* Export buttons */}
                <div style={{ display:"flex", gap:8 }}>
                  <button onClick={startEdit}
                    style={{ display:"flex", alignItems:"center", gap:5, padding:"7px 14px", background:"var(--color-background-secondary)", border:"0.5px solid var(--color-border-secondary)", borderRadius:"var(--border-radius-md)", fontSize:12, color:"var(--color-text-secondary)", cursor:"pointer" }}>
                    <Pencil size={13} /> Edit nodes
                  </button>
                  <button onClick={downloadSVG}
                    style={{ display:"flex", alignItems:"center", gap:5, padding:"7px 14px", background:"var(--color-background-secondary)", border:"0.5px solid var(--color-border-secondary)", borderRadius:"var(--border-radius-md)", fontSize:12, color:"var(--color-text-secondary)", cursor:"pointer" }}>
                    <Download size={13} /> Download SVG
                  </button>
                </div>
              </div>

              <NetworkMap nodes={results.nodes} edges={results.edges} svgRef={svgRef} />

              {/* ── Inline node editor ─────────────────────────────── */}
              {editMode && (
                <div style={{ marginTop:20, border:"0.5px solid var(--color-border-secondary)", borderRadius:"var(--border-radius-md)", overflow:"hidden" }}>
                  <div style={{ padding:"10px 16px", background:"var(--color-background-secondary)", borderBottom:"0.5px solid var(--color-border-tertiary)", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                    <span style={{ fontSize:13, fontWeight:500 }}>Edit node labels</span>
                    <div style={{ display:"flex", gap:8 }}>
                      <button onClick={cancelEdit} style={{ ...S.ghost, padding:"5px 12px", fontSize:12, display:"flex", alignItems:"center", gap:4 }}><X size={12} /> Cancel</button>
                      <button onClick={applyEdit} style={{ ...S.btn, padding:"5px 12px", fontSize:12, display:"flex", alignItems:"center", gap:4 }}><Save size={12} /> Apply</button>
                    </div>
                  </div>
                  <div style={{ maxHeight:320, overflow:"auto" }}>
                    {editedNodes.map((node, i) => {
                      const c = NODE_GRAD[node.type] || NODE_GRAD.process;
                      return (
                        <div key={node.id} style={{ display:"grid", gridTemplateColumns:"100px 1fr 1fr 80px", gap:0, borderBottom:"0.5px solid var(--color-border-tertiary)", alignItems:"center" }}>
                          <div style={{ padding:"8px 12px", display:"flex", alignItems:"center", gap:6 }}>
                            <div style={{ width:10, height:10, background:c.b, borderRadius:2 }} />
                            <span style={{ fontSize:11, color:"var(--color-text-secondary)" }}>{node.type}</span>
                          </div>
                          <div style={{ padding:"6px 8px", borderLeft:"0.5px solid var(--color-border-tertiary)" }}>
                            <input value={node.label} onChange={e => updateEditNode(node.id,"label",e.target.value)}
                              style={{ width:"100%", padding:"4px 8px", border:"0.5px solid var(--color-border-secondary)", borderRadius:4, background:"var(--color-background-secondary)", fontSize:12, color:"var(--color-text-primary)", outline:"none", boxSizing:"border-box" }} />
                          </div>
                          <div style={{ padding:"6px 8px", borderLeft:"0.5px solid var(--color-border-tertiary)" }}>
                            <input value={node.who} onChange={e => updateEditNode(node.id,"who",e.target.value)}
                              placeholder="Role..."
                              style={{ width:"100%", padding:"4px 8px", border:"0.5px solid var(--color-border-secondary)", borderRadius:4, background:"var(--color-background-secondary)", fontSize:12, color:"var(--color-text-primary)", outline:"none", boxSizing:"border-box" }} />
                          </div>
                          <div style={{ padding:"6px 8px", borderLeft:"0.5px solid var(--color-border-tertiary)", display:"flex", alignItems:"center", justifyContent:"center" }}>
                            <label style={{ display:"flex", alignItems:"center", gap:4, cursor:"pointer" }}>
                              <input type="checkbox" checked={node.hasIssue} onChange={e => updateEditNode(node.id,"hasIssue",e.target.checked)} style={{ accentColor:"#EF4444" }} />
                              <span style={{ fontSize:10, color:"var(--color-text-secondary)" }}>Issue</span>
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ padding:"8px 16px", background:"var(--color-background-secondary)", borderTop:"0.5px solid var(--color-border-tertiary)" }}>
                    <span style={{ ...S.muted, fontSize:11 }}>Edit labels and roles, then click Apply to update the map.</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── PROCEDURE ────────────────────────────────────────────── */}
          {tab === "procedure" && (
            <div style={S.card}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:14 }}>
                <h3 style={{ fontSize:15, fontWeight:500, margin:0 }}>Written procedure: {processName}</h3>
                <div style={{ display:"flex", gap:8 }}>
                  <CopyButton text={results.procedure} label="Copy procedure" />
                  <CopyButton text={`# ${processName}\n\n${results.procedure}`} label="Copy with heading" />
                </div>
              </div>
              <div style={{ background:"var(--color-background-secondary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:"var(--border-radius-md)", padding:"16px 20px", fontFamily:"var(--font-mono)", fontSize:13, lineHeight:1.9, whiteSpace:"pre-line", color:"var(--color-text-primary)" }}>
                {results.procedure}
              </div>
            </div>
          )}

          {/* ── ROLES & TOOLS ─────────────────────────────────────────── */}
          {tab === "roles" && (
            <div style={{ display:"grid", gridTemplateColumns:"minmax(0,1fr) minmax(0,1fr)", gap:18 }}>
              <div style={S.card}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:14 }}>
                  <h3 style={{ fontSize:14, fontWeight:500, margin:0, display:"flex", alignItems:"center", gap:6 }}><Users size={14} color="#378ADD"/> Roles</h3>
                  <CopyButton text={(results.roles||[]).map(r=>`${r.role}: ${r.responsibilities}`).join("\n")} label="Copy" />
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                  {results.roles?.map((r,i) => (
                    <div key={i} style={{ padding:"10px 12px", background:"var(--color-background-secondary)", borderRadius:"0 var(--border-radius-md) var(--border-radius-md) 0", borderLeft:"3px solid #378ADD" }}>
                      <div style={{ fontWeight:500, fontSize:13, color:"#378ADD", marginBottom:3 }}>{r.role}</div>
                      <div style={{ ...S.muted, fontSize:12, lineHeight:1.5 }}>{r.responsibilities}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div style={S.card}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:14 }}>
                  <h3 style={{ fontSize:14, fontWeight:500, margin:0, display:"flex", alignItems:"center", gap:6 }}><Wrench size={14} color="#D85A30"/> Systems & docs</h3>
                  <CopyButton text={(results.systems||[]).join("\n")} label="Copy" />
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:7 }}>
                  {results.systems?.map((sys,i) => (
                    <div key={i} style={{ padding:"8px 12px", background:"var(--color-background-secondary)", borderRadius:"var(--border-radius-md)", display:"flex", alignItems:"center", gap:8 }}>
                      <div style={{ width:5, height:5, background:"#D85A30", borderRadius:"50%", flexShrink:0 }} />
                      <span style={{ fontSize:13 }}>{sys}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ── BOTTLENECKS ───────────────────────────────────────────── */}
          {tab === "bottlenecks" && (
            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:4 }}>
                <CopyButton text={(results.bottlenecks||[]).map(b=>`[${b.severity.toUpperCase()}] ${b.issue}\nImpact: ${b.impact}`).join("\n\n")} label="Copy all" />
              </div>
              {!results.bottlenecks?.length
                ? <p style={S.muted}>No significant bottlenecks identified.</p>
                : results.bottlenecks.map((b,i) => (
                  <div key={i} style={{ ...S.card, borderLeft:`3px solid ${sevColor[b.severity]||"#94a3b8"}`, borderTopLeftRadius:0, borderBottomLeftRadius:0 }}>
                    <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:10, marginBottom:7 }}>
                      <span style={{ fontWeight:500, fontSize:14, lineHeight:1.4 }}>{b.issue}</span>
                      <span style={{ background:sevBg[b.severity], color:sevColor[b.severity], padding:"2px 10px", borderRadius:20, fontSize:11, fontWeight:500, flexShrink:0, textTransform:"capitalize" }}>{b.severity}</span>
                    </div>
                    <p style={{ ...S.muted, margin:0, fontSize:13, lineHeight:1.5 }}>Impact: {b.impact}</p>
                  </div>
                ))}
            </div>
          )}

          {/* ── IMPROVEMENTS ─────────────────────────────────────────── */}
          {tab === "improvements" && (
            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:4 }}>
                <CopyButton text={(results.improvements||[]).map((imp,i)=>`${i+1}. [${imp.effort} effort] ${imp.suggestion} (${imp.category})`).join("\n")} label="Copy all" />
              </div>
              {results.improvements?.map((imp,i) => (
                <div key={i} style={{ ...S.card, display:"flex", gap:14, alignItems:"flex-start" }}>
                  <div style={{ width:26, height:26, background:"linear-gradient(135deg,#F97C5A,#D85A30)", borderRadius:"50%", display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontSize:12, fontWeight:600, flexShrink:0, boxShadow:"0 2px 6px rgba(216,90,48,0.3)" }}>{i+1}</div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:14, marginBottom:7, lineHeight:1.5 }}>{imp.suggestion}</div>
                    <div style={{ display:"flex", gap:7, flexWrap:"wrap" }}>
                      <span style={{ background:"var(--color-background-info)", color:"var(--color-text-info)", padding:"2px 10px", borderRadius:20, fontSize:11 }}>{imp.category}</span>
                      <span style={{ background:"var(--color-background-secondary)", color:"var(--color-text-secondary)", padding:"2px 10px", borderRadius:20, fontSize:11 }}>{imp.effort} effort</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── AI OPPORTUNITIES ─────────────────────────────────────── */}
          {tab === "agents" && (
            <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
              <div style={{ padding:"11px 16px", background:"var(--color-background-secondary)", border:"0.5px solid var(--color-border-tertiary)", borderRadius:"var(--border-radius-md)" }}>
                <p style={{ ...S.muted, fontSize:13, margin:0, fontStyle:"italic" }}>
                  Map first. Improve second. <strong style={{ color:"var(--color-text-primary)" }}>Automate third.</strong>
                </p>
              </div>
              {results.agentOpportunities?.map((a,i) => (
                <div key={i} style={S.card}>
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10, flexWrap:"wrap", gap:8 }}>
                    <h4 style={{ fontSize:14, fontWeight:500, display:"flex", alignItems:"center", gap:6, margin:0 }}><Bot size={14} color="#7F77DD"/> {a.agent}</h4>
                    <span style={{ background:a.readiness==="ready now"?"var(--color-background-success)":"var(--color-background-warning)", color:a.readiness==="ready now"?"var(--color-text-success)":"var(--color-text-warning)", padding:"3px 10px", borderRadius:20, fontSize:11, fontWeight:500 }}>
                      {a.readiness==="ready now"?"✓ Ready now":"Process first"}
                    </span>
                  </div>
                  <p style={{ ...S.muted, fontSize:13, marginBottom:6, lineHeight:1.5 }}><strong style={{ color:"var(--color-text-primary)" }}>Problem: </strong>{a.problem}</p>
                  <p style={{ ...S.muted, fontSize:13, margin:0, lineHeight:1.5 }}><strong style={{ color:"var(--color-text-primary)" }}>Value: </strong>{a.value}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return <div style={{ ...S.page, display:"flex", alignItems:"center", justifyContent:"center", minHeight:"100vh" }}><p style={S.muted}>Loading…</p></div>;
}
