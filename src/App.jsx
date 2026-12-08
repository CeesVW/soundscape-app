import React, { useState, useEffect, useMemo, useRef } from "react";

// ─── Settings ─────────────────────────────────────────────────────────────────
// The only block you need to edit. As delivered (SHARING_ENABLED false) the app
// keeps everything on the device and never contacts a server.
// Sharing switches on only when every line below is filled in.
const SETTINGS={
  SHARING_ENABLED:false,                   // true = people are asked whether they want to share their assessments
  SUPABASE_URL:"",                         // e.g. "https://abcdefghijkl.supabase.co"
  SUPABASE_KEY:"",                         // the Publishable key ("sb_publishable_…"). Public by design. Never the secret key.
  CONTROLLER:"",                           // organisation responsible for the shared data (shown in the privacy notice)
  CONTACT:"",                              // e-mail address for privacy questions
  RETENTION:"",                            // how long shared data is kept, e.g. "24 months"
  HOSTING:"the EU (Frankfurt, Germany)",   // where the database is hosted
  CONSENT_VERSION:"draft-2026-11",         // change it whenever the consent or privacy text changes: people are then asked again
};
const APP_VERSION="2.0.0";

// ─── Data layer ───────────────────────────────────────────────────────────────
// Everything is saved on the device first (localStorage). Only if sharing is set
// up above AND the person has agreed, a copy is queued for the database.
// localStorage keys:
//   ss_data       all assessments (same key as v1; older entries are upgraded in place)
//   ss_consent    {status:"granted"|"declined", version, at}
//   ss_device     {secret, key}   random device secret + its SHA-256 (the key is what gets uploaded)
//   ss_sync       {pendingDelete, lastError, lastOkAt}
//   ss_locations  recently used location labels
const SHARING_READY=!!(SETTINGS.SHARING_ENABLED&&/^https?:\/\/\S+$/.test(SETTINGS.SUPABASE_URL)&&SETTINGS.SUPABASE_KEY&&SETTINGS.CONTROLLER&&SETTINGS.CONTACT&&SETTINGS.RETENTION);
if(SETTINGS.SHARING_ENABLED&&!SHARING_READY)console.warn("Soundscape app: SHARING_ENABLED is true but some settings are empty, so sharing stays off.");
const SUPABASE_REST=SETTINGS.SUPABASE_URL.trim().replace(/\/+$/,"").replace(/\/rest\/v1$/,"")+"/rest/v1/";

const LS={
  get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v);}catch{return d;}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch{return false;}},
};

// Labels typed by people: no control characters, no leading = + - @ (spreadsheet formulas), max 80 characters.
const cleanLabel=s=>String(s==null?"":s).replace(/[\u0000-\u001f\u007f]/g," ").replace(/^[\s=+@-]+/,"").trim().slice(0,80);
// A link like https://your-app/?loc=Ward%20A3&session=workshop-1 prefills the location and tags the entries.
const URL_PRESET=(()=>{try{const q=new URLSearchParams(window.location.search);return{location:cleanLabel(q.get("loc")),session:cleanLabel(q.get("session"))};}catch{return{location:"",session:""};}})();

function uuid(){
  if(typeof crypto!=="undefined"&&crypto.randomUUID)return crypto.randomUUID();
  const b=new Uint8Array(16);crypto.getRandomValues(b);
  b[6]=(b[6]&0x0f)|0x40;b[8]=(b[8]&0x3f)|0x80;
  const h=Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

// SHA-256 as hex. Written out here because the browser's built-in version is not available on every page type.
const SHA_K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function sha256Hex(str){
  const bytes=new TextEncoder().encode(str),l=bytes.length,padLen=((l+72)>>6)<<6;
  const m=new Uint8Array(padLen);m.set(bytes);m[l]=0x80;
  const dv=new DataView(m.buffer);
  dv.setUint32(padLen-8,Math.floor(l/536870912));dv.setUint32(padLen-4,(l*8)>>>0);
  let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const w=new Int32Array(64),rr=(x,n)=>(x>>>n)|(x<<(32-n));
  for(let o=0;o<padLen;o+=64){
    for(let i=0;i<16;i++)w[i]=dv.getInt32(o+i*4);
    for(let i=16;i<64;i++){
      const a=w[i-15],b=w[i-2];
      w[i]=(w[i-16]+(rr(a,7)^rr(a,18)^(a>>>3))+w[i-7]+(rr(b,17)^rr(b,19)^(b>>>10)))|0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for(let i=0;i<64;i++){
      const t1=(h+(rr(e,6)^rr(e,11)^rr(e,25))+((e&f)^(~e&g))+SHA_K[i]+w[i])|0;
      const t2=((rr(a,2)^rr(a,13)^rr(a,22))+((a&b)^(a&c)^(b&c)))|0;
      h=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
    }
    h0=(h0+a)|0;h1=(h1+b)|0;h2=(h2+c)|0;h3=(h3+d)|0;h4=(h4+e)|0;h5=(h5+f)|0;h6=(h6+g)|0;h7=(h7+h)|0;
  }
  return[h0,h1,h2,h3,h4,h5,h6,h7].map(x=>(x>>>0).toString(16).padStart(8,"0")).join("");
}

function loadEntries(){const a=LS.get("ss_data",[]);return Array.isArray(a)?a:[];}
// Entries saved by earlier versions get the fields v2 needs. Safe to run on every start.
function migrateEntries(){
  const a=loadEntries();let changed=false;
  for(const e of a){
    if(e&&typeof e==="object"&&!e.record_id){
      e.record_id=uuid();
      if(!e.input_method)e.input_method="direct_2d_slider";
      if(!e.app_version)e.app_version="pre-2.0";
      changed=true;
    }
  }
  if(changed)LS.set("ss_data",a);
  return a;
}
const validEntries=()=>loadEntries().filter(e=>e&&typeof e==="object"&&e.record_id);

// The device identity: a random secret that never leaves the device, and its hash, which travels with shared entries.
function getDevice(){
  let d=LS.get("ss_device",null);
  if(!d||typeof d.secret!=="string"||d.secret.length<32||typeof d.key!=="string"){
    const b=new Uint8Array(32);crypto.getRandomValues(b);
    const secret=Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
    d={secret,key:sha256Hex(secret)};
    LS.set("ss_device",d);
  }
  return d;
}

const getConsent=()=>LS.get("ss_consent",null);
const consentAnswered=()=>{const c=getConsent();return !!c&&c.version===SETTINGS.CONSENT_VERSION;};
const sharingOn=()=>{const c=getConsent();return SHARING_READY&&!!c&&c.status==="granted"&&c.version===SETTINGS.CONSENT_VERSION;};
const getSync=()=>LS.get("ss_sync",{})||{};
const setSync=patch=>LS.set("ss_sync",{...getSync(),...patch});

const getRecentLocations=()=>{const a=LS.get("ss_locations",[]);return Array.isArray(a)?a.filter(x=>typeof x==="string"&&x):[];};
function rememberLocation(loc){
  if(!loc)return;
  const a=getRecentLocations().filter(x=>x.toLowerCase()!==loc.toLowerCase());
  a.unshift(loc);LS.set("ss_locations",a.slice(0,6));
}

// One assessment as a database row. The note (free_note) is deliberately not part of it.
function toRow(e,device,consent){
  if(!Number.isFinite(e.valence)||!Number.isFinite(e.eventfulness)||!e.timestamp||!consent)return null;
  const clamp=v=>Math.max(-1,Math.min(1,v));
  return{
    RecordID:e.record_id,
    LocationID:cleanLabel(e.location)||null,
    SessionID:cleanLabel(e.session)||null,
    ISOPleasant:clamp(e.valence),
    ISOEventful:clamp(e.eventfulness),
    input_method:e.input_method||"direct_2d_slider",
    assessment_type:e.assessment_type==="moment"||e.assessment_type==="space"?e.assessment_type:null,
    descriptors:Array.isArray(e.descriptors)?e.descriptors.map(cleanLabel).filter(Boolean).slice(0,120):[],
    sources:Array.isArray(e.sources)?e.sources.map(cleanLabel).filter(Boolean).slice(0,20):[],
    information_value:[0,0.5,1].includes(e.information_value)?e.information_value:null,
    participant_key:device.key,
    app_version:String(e.app_version||"pre-2.0").slice(0,20),
    consent_version:consent.version,
    consent_timestamp:consent.at,
    recorded_at:e.timestamp,
  };
}

async function sbPost(path,body){
  const key=SETTINGS.SUPABASE_KEY;
  const headers={"Content-Type":"application/json","apikey":key,"Prefer":"return=minimal"};
  // New "sb_…" keys go in the apikey header only; legacy anon keys (JWTs) are also sent as a Bearer token.
  if(!key.startsWith("sb_"))headers["Authorization"]="Bearer "+key;
  const ctl=typeof AbortController!=="undefined"?new AbortController():null;
  const timer=ctl?setTimeout(()=>ctl.abort(),15000):null;
  try{
    const res=await fetch(SUPABASE_REST+path,{method:"POST",headers,body:JSON.stringify(body),keepalive:true,signal:ctl?ctl.signal:undefined});
    let data=null;try{data=await res.json();}catch{}
    return{ok:res.ok,status:res.status,data};
  }finally{if(timer)clearTimeout(timer);}
}

// Uploads whatever is waiting. Called on start, after saving, and when the device comes back online.
// Each entry carries an id made on the device, so a retry can never create a duplicate row.
let syncRunning=false,syncAgain=false;
async function runSync(onChange){
  if(!SHARING_READY)return;
  if(syncRunning){syncAgain=true;return;}
  syncRunning=true;
  const changed=()=>{if(onChange)onChange();};
  try{
    do{
      syncAgain=false;
      try{
        // 1. A pending "stop sharing and delete" always goes first.
        if(getSync().pendingDelete){
          const r=await sbPost("rpc/delete_my_assessments",{p_secret:getDevice().secret});
          if(!r.ok)throw{status:r.status,data:r.data};
          const a=loadEntries();
          a.forEach(e=>{if(e&&typeof e==="object"){delete e.synced_at;delete e.sync_skip;}});
          if(!LS.set("ss_data",a)||!setSync({pendingDelete:false}))throw{status:-1,data:{message:"Could not write to this device's storage"}};
          changed();
        }
        // 2. Upload entries one by one while the person is sharing.
        for(let guard=validEntries().length+5;guard>0;guard--){
          if(!sharingOn()||getSync().pendingDelete)break;
          const e=validEntries().find(x=>!x.synced_at&&!x.sync_skip);
          if(!e)break;
          const row=toRow(e,getDevice(),getConsent());
          let mark;
          if(!row)mark={sync_skip:"incomplete entry"};
          else{
            const r=await sbPost("assessments",row);
            if(!sharingOn()){setSync({pendingDelete:true});syncAgain=true;break;}   // sharing was stopped while this was on its way: delete it again
            const code=r.data&&r.data.code?String(r.data.code):"";
            if(r.ok||r.status===409)mark={synced_at:new Date().toISOString()};            // 409 = an earlier attempt already stored it
            else if(r.status===400&&/^(22|23)/.test(code))mark={sync_skip:String(r.data.message||code).slice(0,160)};  // this entry is malformed: skip it, don't block the rest
            else throw{status:r.status,data:r.data};
          }
          const a=loadEntries(),t=a.find(x=>x&&x.record_id===e.record_id);
          if(!t)break;
          Object.assign(t,mark);
          if(!LS.set("ss_data",a))throw{status:-1,data:{message:"Could not write to this device's storage"}};
          changed();
        }
        setSync({lastError:null,lastOkAt:new Date().toISOString()});
      }catch(err){
        const d=err&&err.data;
        setSync({lastError:{
          status:(err&&err.status)||0,
          code:String((d&&d.code)||""),
          message:String((d&&(d.message||d.msg||d.error))||(err&&err.message)||"No connection").slice(0,200),
          at:new Date().toISOString(),
        }});
        syncAgain=false;
      }
    }while(syncAgain);
  }finally{syncRunning=false;changed();}
}

// "Try again": entries that were set aside as unusable get one more chance as well.
function retrySync(onChange){
  const a=loadEntries();
  a.forEach(e=>{if(e&&typeof e==="object")delete e.sync_skip;});
  LS.set("ss_data",a);
  return runSync(onChange);
}

// The person's own entries as a CSV with Soundscapy / ISD column names.
const CSV_COLUMNS=["LocationID","SessionID","GroupID","RecordID","PAQ1","PAQ2","PAQ3","PAQ4","PAQ5","PAQ6","PAQ7","PAQ8","ISOPleasant","ISOEventful","input_method","assessment_type","descriptors","sources","information_value","recorded_at","app_version","note"];
function entriesToCsv(entries){
  const group=getDevice().key.slice(0,8);
  const cell=v=>{
    if(v==null)return"";
    let s=String(v);
    if(/^[=+@\t\r-]/.test(s)&&isNaN(Number(s)))s="'"+s;        // keep spreadsheets from reading text as a formula
    return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  };
  const lines=[CSV_COLUMNS.join(",")];
  for(const e of entries){
    const loc=cleanLabel(e.location)||"Unspecified";
    const d=new Date(e.timestamp);
    const day=isNaN(d)?"":`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    const row={
      LocationID:loc,SessionID:cleanLabel(e.session)||`${loc}_${day}`,GroupID:group,RecordID:e.record_id,
      ISOPleasant:Number.isFinite(e.valence)?e.valence:"",ISOEventful:Number.isFinite(e.eventfulness)?e.eventfulness:"",
      input_method:e.input_method||"direct_2d_slider",assessment_type:e.assessment_type,
      descriptors:Array.isArray(e.descriptors)?e.descriptors.join("; "):"",
      sources:Array.isArray(e.sources)?e.sources.join("; "):"",
      information_value:e.information_value,recorded_at:e.timestamp,app_version:e.app_version||"pre-2.0",note:e.free_note,
    };
    lines.push(CSV_COLUMNS.map(c=>cell(row[c])).join(","));
  }
  return lines.join("\r\n")+"\r\n";
}
function downloadCsv(){
  const blob=new Blob([entriesToCsv(validEntries())],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=`soundscape-entries-${new Date().toISOString().slice(0,10)}.csv`;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

// Privacy notice, built from the settings above. DRAFT wording: have it checked before sharing is switched on.
const PRIVACY_SECTIONS=SHARING_READY?[
  ["On this device","Every assessment is saved in this browser, so you can see and download your own entries. Clearing your browser data removes them."],
  ["If you choose to share","A copy of each assessment goes to a research database: your two ratings, the words and sound sources you pick, the information value, the location label, the time and the app version. Your notes are never sent. No name, e-mail address or account is involved."],
  ["The random code","Shared entries carry a random code made on this device. It keeps your entries together and lets this device delete them again. It does not say who you are."],
  ["Who is responsible",`${SETTINGS.CONTROLLER} is responsible for the shared data. Questions or requests: ${SETTINGS.CONTACT}.`],
  ["Why, and on what basis","To study how people experience the sound of spaces and to improve acoustic design. Results are reported for groups, never for individuals. The legal basis is your consent."],
  ["Where and how long",`The database is hosted in ${SETTINGS.HOSTING} by Supabase, which processes the data on our behalf. Shared data is kept for ${SETTINGS.RETENTION} and is then deleted or made fully anonymous.`],
  ["Your choices and rights","You can stop sharing at any time under Your data. That deletes everything this device has shared. You can download your own entries there too. You have the right to ask for access, correction or deletion, and to complain to the Dutch Data Protection Authority (Autoriteit Persoonsgegevens). Because we do not know who you are, we can only find your entries through this device."],
]:[
  ["On this device only","This app saves your assessments in this browser. Nothing is sent to anyone. Clearing your browser data removes them."],
];

// ─── Color system (v2: light theme) ───────────────────────────────────────────
// Backgrounds are light tints; accents are dark enough for white text (≥4.5:1)
// and for use as text on the tints (≥4.5:1). Checked over the full slider grid.
const INK="#2A2620";                    // primary text
const SOFT="#5A544B";                   // secondary text (≥6:1 on every background)
const CREAM="#f4f2ed";                  // neutral background (welcome, type)
const LINE="rgba(42,38,32,0.14)";       // hairlines and borders
const LINE_STRONG="rgba(42,38,32,0.28)";
const CARD="rgba(255,255,255,0.6)";     // card / pill surface
const CARD_ON="rgba(255,255,255,0.92)"; // selected card surface
const GREEN="#2d4a38";                  // brand green (welcome, save)

const QUAD_BG={monotonous:[208,221,247],chaotic:[251,213,207],calm:[205,236,216],vibrant:[253,229,180]};
const QUAD_ACCENT={monotonous:[46,84,150],chaotic:[168,48,44],calm:[30,110,66],vibrant:[128,80,4]};
function lerpArr(a,b,t){return a.map((v,i)=>Math.round(v+(b[i]-v)*t));}
function toCSS(arr){return `rgb(${arr[0]},${arr[1]},${arr[2]})`;}
function quadColor(v,e,palette){
  const tv=(v+1)/2,te=(e+1)/2;
  return toCSS(lerpArr(lerpArr(palette.monotonous,palette.chaotic,te),lerpArr(palette.calm,palette.vibrant,te),tv));
}
function quadAccentArr(v,e){
  const tv=(v+1)/2,te=(e+1)/2;
  return lerpArr(lerpArr(QUAD_ACCENT.monotonous,QUAD_ACCENT.chaotic,te),lerpArr(QUAD_ACCENT.calm,QUAD_ACCENT.vibrant,te),tv);
}

const VALENCE_LABEL=v=>v<=-0.7?"Very unpleasant":v<=-0.3?"Unpleasant":v<=0.3?"Neutral":v<=0.7?"Pleasant":"Very pleasant";
const EVENT_LABEL=e=>e<=-0.7?"Very uneventful":e<=-0.3?"Uneventful":e<=0.3?"Neutral":e<=0.7?"Eventful":"Very eventful";
const QUAD_LABEL=(v,e)=>{
  if(v>0.25&&e>0.25)return"Vibrant";if(v>0.25&&e<-0.25)return"Calm";
  if(v<-0.25&&e>0.25)return"Chaotic";if(v<-0.25&&e<-0.25)return"Monotonous";
  if(v>0.25)return"Pleasant";if(v<-0.25)return"Annoying";
  if(e>0.25)return"Eventful";if(e<-0.25)return"Uneventful";
  return"Neutral";
};

// ─── Word pool with coordinates ───────────────────────────────────────────────
const WORD_POOL=[
  {word:"Serene",v:0.92,e:-0.65},{word:"Peaceful",v:0.88,e:-0.70},{word:"Tranquil",v:0.85,e:-0.75},
  {word:"Pleasant",v:0.88,e:0.00},{word:"Agreeable",v:0.82,e:0.05},{word:"Relaxing",v:0.80,e:-0.60},
  {word:"Restful",v:0.80,e:-0.55},{word:"Appealing",v:0.78,e:-0.05},{word:"Calm",v:0.76,e:-0.75},
  {word:"Soothing",v:0.75,e:-0.65},{word:"Inviting",v:0.75,e:0.10},{word:"Harmonious",v:0.74,e:-0.50},
  {word:"Comfortable",v:0.72,e:-0.45},{word:"Welcoming",v:0.70,e:0.05},{word:"Gentle",v:0.70,e:-0.55},
  {word:"Refreshing",v:0.70,e:0.20},{word:"Natural",v:0.66,e:-0.50},{word:"Quiet",v:0.65,e:-0.80},
  {word:"Soft",v:0.62,e:-0.60},{word:"Still",v:0.55,e:-0.75},{word:"Exciting",v:0.80,e:0.70},
  {word:"Vibrant",v:0.76,e:0.75},{word:"Lively",v:0.70,e:0.80},{word:"Stimulating",v:0.70,e:0.65},
  {word:"Full of life",v:0.66,e:0.85},{word:"Dynamic",v:0.62,e:0.75},{word:"Animated",v:0.65,e:0.70},
  {word:"Varied",v:0.52,e:0.70},{word:"Steady",v:0.15,e:-0.65},{word:"Constant",v:0.05,e:-0.75},
  {word:"Eventful",v:0.00,e:0.90},{word:"Uneventful",v:0.00,e:-0.90},{word:"Mobile",v:0.10,e:0.80},
  {word:"Active",v:0.40,e:0.85},{word:"Busy",v:0.32,e:0.90},{word:"Bustling",v:0.46,e:0.80},
  {word:"Energetic",v:0.56,e:0.85},{word:"Ever-changing",v:0.10,e:0.75},
  {word:"Uncomfortable",v:-0.70,e:0.05},{word:"Disagreeable",v:-0.74,e:-0.05},
  {word:"Irritating",v:-0.80,e:0.20},{word:"Annoying",v:-0.84,e:0.10},{word:"Unpleasant",v:-0.90,e:0.00},
  {word:"Bland",v:-0.60,e:-0.70},{word:"Tedious",v:-0.65,e:-0.65},{word:"Empty",v:-0.60,e:-0.80},
  {word:"Flat",v:-0.65,e:-0.80},{word:"Dull",v:-0.70,e:-0.70},{word:"Boring",v:-0.65,e:-0.75},
  {word:"Monotonous",v:-0.74,e:-0.75},{word:"Dreary",v:-0.74,e:-0.65},{word:"Stagnant",v:-0.70,e:-0.80},
  {word:"Sterile",v:-0.70,e:-0.55},{word:"Lifeless",v:-0.80,e:-0.70},{word:"Dead",v:-0.85,e:-0.75},
  {word:"Depressing",v:-0.85,e:-0.60},{word:"Tense",v:-0.65,e:0.60},{word:"Restless",v:-0.55,e:0.80},
  {word:"Intrusive",v:-0.70,e:0.70},{word:"Disruptive",v:-0.70,e:0.65},{word:"Hectic",v:-0.60,e:0.85},
  {word:"Loud",v:-0.50,e:0.90},{word:"Jarring",v:-0.80,e:0.55},{word:"Harsh",v:-0.74,e:0.50},
  {word:"Stressful",v:-0.76,e:0.60},{word:"Disturbing",v:-0.80,e:0.65},
  {word:"Overwhelming",v:-0.80,e:0.70},{word:"Oppressive",v:-0.85,e:0.55},
  {word:"Chaotic",v:-0.74,e:0.75},{word:"Noisy",v:-0.70,e:0.80},
];
function selectWords(v,e,n=12){
  return WORD_POOL.map(w=>({...w,dist:Math.sqrt((w.v-v)**2+(w.e-e)**2)}))
    .sort((a,b)=>a.dist-b.dist).slice(0,n).map(w=>w.word);
}

const ALL_WORDS_SORTED=[
  "Serene","Heavenly","Idyllic","Peaceful","Blissful","Paradisiac",
  "Tranquil","Harmonious","Restorative","Pastoral","Pure","Pristine",
  "Agreeable","Pleasant","Inviting","Appealing","Refreshing","Welcoming",
  "Restful","Relaxing","Soothing","Comfortable","Calming","Reassuring",
  "Calm","Gentle","Soft","Natural","Quiet","Still","Hushed","Muted",
  "Steady","Balanced","Clear","Familiar","Ordinary","Neutral","Domestic",
  "Full of atmosphere","Inspiring","Interesting","Stimulating","Exciting",
  "Full of life","Vibrant","Lively","Animated","Dynamic","Energetic",
  "Active","Bustling","Busy","Mobile","Varied","Ever-changing","Eventful",
  "Uneventful","Unchanging","Constant","Repetitive","Predictable",
  "Uncomfortable","Unpleasant","Disagreeable","Unsuitable","Unwelcoming",
  "Irritating","Intrusive","Distracting","Disturbing","Bothersome",
  "Annoying","Aggravating","Maddening",
  "Bland","Flat","Empty","Dull","Tedious","Boring","Monotonous",
  "Dreary","Lifeless","Stagnant","Sterile","Dead","Bleak","Desolate",
  "Depressing","Oppressive",
  "Restless","Tense","Unsettling","Discomforting","Hectic","Loud",
  "Disruptive","Jarring","Harsh","Abrasive","Grating",
  "Stressful","Overwhelming","Threatening","Alarming","Frantic",
  "Turbulent","Chaotic","Noisy","Deafening",
];

// ─── Sources (no emojis) ──────────────────────────────────────────────────────
const SOURCES=[
  {id:"voices",label:"Voices"},{id:"hvac",label:"HVAC / ventilation"},
  {id:"medical",label:"Medical equipment"},{id:"alarms",label:"Alarms & alerts"},
  {id:"footsteps",label:"Footsteps"},{id:"traffic",label:"Traffic"},
  {id:"nature",label:"Nature sounds"},{id:"music",label:"Music / audio"},
  {id:"water",label:"Water"},{id:"construction",label:"Construction"},
];
const INFO_OPTIONS=[
  {value:0,label:"None",sub:"Purely background noise"},
  {value:0.5,label:"Some",sub:"Occasionally useful"},
  {value:1,label:"High",sub:"Clinically relevant"},
];

// ─── Shared styles ────────────────────────────────────────────────────────────
const pillStyle=active=>({
  padding:"7px 14px",borderRadius:"100px",fontSize:"13px",cursor:"pointer",
  fontFamily:"'DM Sans',sans-serif",transition:"all 0.15s",
  background:active?INK:CARD,
  border:active?"1px solid transparent":`1px solid ${LINE_STRONG}`,
  color:active?CREAM:INK,
});
const sBtnStyle={padding:"14px 20px",borderRadius:"12px",fontSize:"14px",cursor:"pointer",fontFamily:"'DM Sans',sans-serif",background:"transparent",border:`1px solid ${LINE_STRONG}`,color:INK};
const pBtnStyle=(bg2,op=1)=>({width:"100%",padding:"14px 20px",borderRadius:"12px",fontSize:"14px",cursor:"pointer",fontFamily:"'DM Sans',sans-serif",background:bg2,border:"none",color:"white",opacity:op,transition:"opacity 0.2s"});

const linkBtnStyle={background:"none",border:"none",padding:"4px 0",cursor:"pointer",color:SOFT,fontSize:"13px",fontFamily:"'DM Sans',sans-serif",textDecoration:"underline",textUnderlineOffset:"3px"};
const smallBtnStyle={padding:"9px 14px",borderRadius:"100px",fontSize:"13px",cursor:"pointer",fontFamily:"'DM Sans',sans-serif",background:CARD_ON,border:`1px solid ${LINE_STRONG}`,color:INK};

// ─── Info bubble ──────────────────────────────────────────────────────────────
function InfoBubble({text}){
  const[open,setOpen]=useState(false);
  return(
    <div style={{position:"relative",display:"inline-block"}}>
      <button onClick={()=>setOpen(x=>!x)} aria-label="More information" style={{
        width:"24px",height:"24px",borderRadius:"50%",border:`1px solid ${LINE_STRONG}`,
        background:CARD,cursor:"pointer",color:SOFT,
        fontSize:"13px",display:"flex",alignItems:"center",justifyContent:"center",
        fontFamily:"Georgia,serif",fontStyle:"italic",padding:0,flexShrink:0,
      }}>i</button>
      {open&&(
        <div style={{
          position:"absolute",top:"32px",right:0,zIndex:10,
          background:"#ffffff",border:`1px solid ${LINE}`,
          borderRadius:"10px",padding:"12px 14px",width:"220px",
          fontSize:"13px",color:INK,lineHeight:1.55,
          boxShadow:"0 8px 28px rgba(42,38,32,0.16)",animation:"ss-fade 0.15s ease both",
        }}>
          {text}
        </div>
      )}
    </div>
  );
}

// ─── Sound form ───────────────────────────────────────────────────────────────
// A layered, animated shape that stands in for the soundscape.
// SoundForm (below) draws it with WebGL; SoundFormSVG is the fallback for
// browsers without WebGL.
//   Pleasantness → petal softness and colour: round, full petals when pleasant,
//                  thin irregular spikes when unpleasant.
//   Eventfulness → amount of life: more lobes, deeper relief, faster motion and
//                  outward ripples when eventful; a slow, almost still disc when not.
// Drawn straight to the SVG nodes each frame (no React re-render) so it stays smooth.
const HUE8=[
  {h:78,s:52,l:56},  // pleasant    yellow-green
  {h:44,s:84,l:57},  // vibrant     amber
  {h:24,s:84,l:58},  // eventful    orange
  {h:356,s:70,l:58}, // chaotic     red
  {h:290,s:40,l:55}, // annoying    purple
  {h:220,s:54,l:57}, // monotonous  blue
  {h:186,s:40,l:55}, // uneventful  teal
  {h:140,s:38,l:55}, // calm        green
];
const FORM_NEUTRAL={h:150,s:14,l:68};
function formColor(p,e){
  const mag=Math.min(1,Math.hypot(p,e));
  const w=((Math.atan2(e,p)*180/Math.PI+360)%360)/45;
  const i=Math.floor(w)%8,f=w-Math.floor(w),a=HUE8[i],b=HUE8[(i+1)%8];
  const wrap=d=>d>180?d-360:d<-180?d+360:d;
  const h=a.h+wrap(b.h-a.h)*f,m=Math.pow(mag,0.7);
  return{
    h:(FORM_NEUTRAL.h+wrap(h-FORM_NEUTRAL.h)*m+720)%360,
    s:FORM_NEUTRAL.s+(a.s+(b.s-a.s)*f-FORM_NEUTRAL.s)*m,
    l:FORM_NEUTRAL.l+(a.l+(b.l-a.l)*f-FORM_NEUTRAL.l)*m,
  };
}
const FORM_LAYERS=6,FORM_RINGS=3,FORM_PTS=240;
function formPath(p,e,ph,R,c,scale,rot,seed){
  const un=Math.max(0,-p),pl=Math.max(0,p),en=(e+1)/2;
  const n=4+en*5+un*en*3,n0=Math.floor(n);
  let fr=n-n0;fr=fr*fr*(3-2*fr);
  const amp=0.10+0.20*en+0.08*Math.abs(p);
  const k=1+2.8*un-0.5*pl;                 // <1 = fat petals, >1 = thin spikes
  const jit=0.085*un*(0.35+en);            // irregularity, unpleasant only
  const squash=1-0.14*un*(1-en);           // monotonous: slightly flattened
  let d="";
  for(let j=0;j<FORM_PTS;j++){
    const th=j/FORM_PTS*Math.PI*2,a=th-rot;
    const u0=Math.pow((Math.sin(n0*a)+1)/2,k),u1=Math.pow((Math.sin((n0+1)*a)+1)/2,k);
    const z=jit*(Math.sin(5*th+1.7+ph*0.9+seed)+0.6*Math.sin(13*th-ph*1.3+seed*2.1));
    const r=R*scale*(1-amp*0.55+amp*(u0+(u1-u0)*fr)+z);
    d+=(j?"L":"M")+(c+r*Math.cos(th)).toFixed(1)+" "+(c+r*Math.sin(th)*squash).toFixed(1);
  }
  return d+"Z";
}
let formUid=0;
function SoundFormSVG({valence,eventfulness,size=250,frozen=false}){
  const idRef=useRef(null);
  if(idRef.current===null)idRef.current="sf"+(formUid++);
  const id=idRef.current;
  const target=useRef({p:valence,e:eventfulness});
  target.current={p:valence,e:eventfulness};
  const layers=useRef([]),rings=useRef([]),glow=useRef([]);
  useEffect(()=>{
    const reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const st={p:target.current.p,e:target.current.e,rot:0,breath:0,ring:0};
    const c=size/2,R=size*0.30;
    let raf,last=performance.now();
    const tick=now=>{
      const dt=reduce?0:Math.min(0.05,(now-last)/1000);last=now;
      st.p+=(target.current.p-st.p)*0.14;
      st.e+=(target.current.e-st.e)*0.14;
      const en=(st.e+1)/2,un=Math.max(0,-st.p);
      st.rot+=dt*(0.03+0.26*en+0.10*un*en);
      st.breath+=dt*(0.7+2.2*en);
      st.ring+=dt*(0.10+0.34*en);
      const col=formColor(st.p,st.e);
      const n=4+en*5+un*en*3;
      for(let i=0;i<FORM_LAYERS;i++){
        const el=layers.current[i];if(!el)continue;
        const depth=i/(FORM_LAYERS-1);
        const scale=(1-depth*0.64)*(1+0.03*Math.sin(st.breath-depth*1.5));
        const rot=(i%2?1:-1)*st.rot+depth*Math.PI*1.1/n;
        el.setAttribute("d",formPath(st.p,st.e,st.rot*4,R,c,scale,rot,i));
        const l=Math.min(90,col.l+26)+(col.l-8-Math.min(90,col.l+26))*depth;
        el.setAttribute("fill",`hsla(${col.h.toFixed(0)},${Math.min(100,col.s*(0.8+0.45*depth)).toFixed(0)}%,${l.toFixed(0)}%,${(0.55+0.4*depth).toFixed(2)})`);
      }
      for(let i=0;i<FORM_RINGS;i++){
        const el=rings.current[i];if(!el)continue;
        const prog=(st.ring+i/FORM_RINGS)%1;
        el.setAttribute("d",formPath(st.p,st.e,st.rot*4,R,c,1.02+prog*0.5,-st.rot,0));
        el.setAttribute("stroke",`hsla(${col.h.toFixed(0)},${col.s.toFixed(0)}%,${(col.l-6).toFixed(0)}%,${(Math.pow(1-prog,1.6)*Math.min(1,prog*6)*(0.05+0.5*en)).toFixed(3)})`);
        el.setAttribute("stroke-width",(0.8+1.2*en).toFixed(2));
      }
      if(glow.current[0]){
        glow.current[0].setAttribute("stop-color",`hsla(${col.h.toFixed(0)},${col.s.toFixed(0)}%,${Math.min(88,col.l+14).toFixed(0)}%,0.55)`);
        glow.current[1].setAttribute("stop-color",`hsla(${col.h.toFixed(0)},${col.s.toFixed(0)}%,${Math.min(88,col.l+14).toFixed(0)}%,0)`);
      }
      if(!frozen)raf=requestAnimationFrame(tick);
    };
    raf=requestAnimationFrame(tick);
    return()=>cancelAnimationFrame(raf);
  },[size,frozen]);
  const c=size/2,R=size*0.30;
  return(
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" style={{display:"block",overflow:"visible"}}>
      <defs>
        <radialGradient id={id+"g"}>
          <stop ref={el=>glow.current[0]=el} offset="35%" stopColor="rgba(255,255,255,0)"/>
          <stop ref={el=>glow.current[1]=el} offset="100%" stopColor="rgba(255,255,255,0)"/>
        </radialGradient>
        <radialGradient id={id+"c"}>
          <stop offset="0%" stopColor="rgba(255,255,255,0.75)"/>
          <stop offset="100%" stopColor="rgba(255,255,255,0)"/>
        </radialGradient>
      </defs>
      <circle cx={c} cy={c} r={R*1.6} fill={`url(#${id}g)`}/>
      {Array.from({length:FORM_RINGS},(_,i)=><path key={"r"+i} ref={el=>rings.current[i]=el} fill="none"/>)}
      {Array.from({length:FORM_LAYERS},(_,i)=><path key={"l"+i} ref={el=>layers.current[i]=el} strokeLinejoin="round"/>)}
      <circle cx={c-R*0.06} cy={c-R*0.08} r={R*0.34} fill={`url(#${id}c)`}/>
    </svg>
  );
}

// ─── Sound form, WebGL version ────────────────────────────────────────────────
// Same geometry as SoundFormSVG, but computed per pixel on the GPU: feathered
// edges, three-hue gradients, rim light and tinted shading between layers.
const FORM_VERT="attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const FORM_FRAG=`
precision highp float;
uniform vec2 u_res;
uniform float u_p,u_e,u_rot,u_breath,u_ring;
uniform vec3 u_col,u_bg;
#define PI 3.14159265
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
// petal profile: k<1 fat petals, k>1 thin spikes; n may be fractional (cross-fades lobe counts)
float lobe(float a,float n,float k){
  float n0=floor(n),fr=n-n0;fr=fr*fr*(3.-2.*fr);
  float u0=pow(max(.5+.5*sin(n0*a),1e-4),k),u1=pow(max(.5+.5*sin((n0+1.)*a),1e-4),k);
  return mix(u0,u1,fr);}
float jitter(float th,float s){return sin(5.*th+1.7+u_rot*3.6+s)+.6*sin(13.*th-u_rot*5.2+s*2.1);}
uniform vec3 u_col2,u_col3;
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*u_res)/min(u_res.x,u_res.y)*2.;
  float r=length(uv),th=atan(uv.y,uv.x);
  float un=max(0.,-u_p),pl=max(0.,u_p),en=(u_e+1.)*.5;
  float n=4.+en*5.+un*en*3.;
  float amp=.10+.20*en+.08*abs(u_p);
  float k=1.+2.8*un-.5*pl;
  float jit=.085*un*(.35+en);
  vec3 lite=mix(u_col,vec3(1.),.6);
  vec3 c=u_bg;

  vec3 cA=u_col,cB=u_col2,cC=u_col3;
  float px=2./min(u_res.x,u_res.y);
  // halo: wide and pale, then a tighter, more saturated one
  c=mix(c,mix(cB,vec3(1.),.45),.62*exp(-r*r*3.6));
  c=mix(c,mix(cA,vec3(1.),.20),.25*exp(-r*r*9.));
  // ripples: soft bands that widen as they travel
  for(int i=0;i<3;i++){
    float pr=fract(u_ring+float(i)/3.);
    float Rr=.60*(1.02+pr*.5)*(1.-amp*.55+amp*lobe(th+u_rot,n,k));
    float a=pow(1.-pr,1.6)*min(1.,pr*6.)*(.02+.20*en);
    float w=.03+.06*pr;
    c=mix(c,mix(cA,cB,.5),a*exp(-pow((r-Rr)/w,2.)));
  }
  for(int i=0;i<6;i++){
    float fi=float(i),depth=fi/5.;
    float sc=(1.-depth*.64)*(1.+.03*sin(u_breath-depth*1.5));
    float dir=mod(fi,2.)<.5?-1.:1.;
    float u=lobe(th-(dir*u_rot+depth*PI*1.1/n),n,k);
    float Ri=.60*sc*(1.-amp*.55+amp*u+jit*jitter(th,fi));
    float d=r-Ri;
    // outer layers are softer than inner ones, like a shallow depth of field
    float feather=max(px*1.2,mix(.045,.006,pow(depth,.6)));
    float mask=smoothstep(feather,-feather,d);
    // contact shade on the layer below, tinted instead of grey
    float sh=(1.-smoothstep(0.,.05+.07*(1.-depth),d))*step(0.,d);
    c*=mix(vec3(1.),mix(cC,vec3(1.),.55),sh*(.10+.25*depth));
    float t=clamp(r/max(Ri,1e-3),0.,1.);
    float ir=.5+.5*sin(th*2.+u_rot*1.3*dir+depth*5.);   // slow hue drift around each layer
    vec3 lc=mix(mix(cC,cA,ir*.6),mix(cA,cB,.35+.45*ir),smoothstep(.15,1.,t));
    lc=mix(mix(lc,vec3(1.),.62),lc,pow(depth,.7));       // pale outside, saturated inside
    lc*=.93+.10*t;
    lc+=.05*dot(uv,vec2(-.6,.7));
    // rim light just inside each edge
    lc=mix(lc,vec3(1.),(.10+.22*(1.-depth))*exp(-pow((d+feather*1.5)/(.014+feather),2.)));
    c=mix(c,lc,mask*mix(.42,.94,pow(depth,.8)));
  }
  c=mix(c,mix(cB,vec3(1.),.7),.35*exp(-r*r*30.));
  c=mix(c,vec3(1.),.8*exp(-r*r*120.));
  c+=(hash(gl_FragCoord.xy)-.5)*.014;
  c=mix(u_bg,c,smoothstep(1.,.84,r));   // fade to the page colour so the canvas has no visible edge
  gl_FragColor=vec4(c,1.);
}`;
function hslToRgb(h,s,l){
  s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l);
  const f=n=>l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));
  return[f(0),f(8),f(4)];
}
function buildFormProgram(gl){
  const sh=(type,src)=>{const o=gl.createShader(type);gl.shaderSource(o,src);gl.compileShader(o);
    if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o;};
  const p=gl.createProgram();
  gl.attachShader(p,sh(gl.VERTEX_SHADER,FORM_VERT));gl.attachShader(p,sh(gl.FRAGMENT_SHADER,FORM_FRAG));
  gl.bindAttribLocation(p,0,"a");gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));
  const u={};["u_res","u_p","u_e","u_rot","u_breath","u_ring","u_col","u_col2","u_col3","u_bg"].forEach(n=>u[n]=gl.getUniformLocation(p,n));
  const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  return{p,u,buf};
}
// Draws one frame of the form into a WebGL canvas of px × px.
function drawForm(gl,prog,px,st,bg){
  const c=formColor(st.p,st.e),u=prog.u;
  gl.viewport(0,0,px,px);gl.useProgram(prog.p);
  gl.uniform2f(u.u_res,px,px);
  gl.uniform1f(u.u_p,st.p);gl.uniform1f(u.u_e,st.e);
  gl.uniform1f(u.u_rot,st.rot);gl.uniform1f(u.u_breath,st.breath);gl.uniform1f(u.u_ring,st.ring);
  gl.uniform3fv(u.u_col,hslToRgb(c.h,c.s,c.l));
  gl.uniform3fv(u.u_col2,hslToRgb((c.h+26)%360,c.s,Math.min(80,c.l+8)));
  gl.uniform3fv(u.u_col3,hslToRgb((c.h+342)%360,Math.min(100,c.s*1.15),c.l-10));
  gl.uniform3f(u.u_bg,Math.round(bg[0])/255,Math.round(bg[1])/255,Math.round(bg[2])/255);
  gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
}
function SoundForm({valence,eventfulness,size=250,frozen=false}){
  const cvRef=useRef(null);
  const target=useRef({p:valence,e:eventfulness});
  target.current={p:valence,e:eventfulness};
  const[fallback,setFallback]=useState(false);
  useEffect(()=>{
    const cv=cvRef.current;if(!cv)return;
    let gl=null,prog=null;
    try{
      gl=cv.getContext("webgl",{antialias:false,alpha:false,preserveDrawingBuffer:frozen})||cv.getContext("experimental-webgl");
      if(gl)prog=buildFormProgram(gl);
    }catch(err){gl=null;}
    if(!gl||!prog){setFallback(true);return;}
    const dpr=Math.min(3,window.devicePixelRatio||1),px=Math.round(size*dpr);
    cv.width=px;cv.height=px;
    // The canvas is opaque, so it paints the page's own background colour
    // (read live, including mid-transition) to stay seamless.
    const shell=cv.closest("[data-ss-shell]");
    const reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const st={p:target.current.p,e:target.current.e,rot:1.3,breath:0,ring:0.2};
    let raf,last=performance.now();
    const tick=now=>{
      const dt=reduce?0:Math.min(0.05,(now-last)/1000);last=now;
      st.p+=(target.current.p-st.p)*0.14;
      st.e+=(target.current.e-st.e)*0.14;
      const en=(st.e+1)/2,un=Math.max(0,-st.p);
      st.rot+=dt*(0.03+0.26*en+0.10*un*en);
      st.breath+=dt*(0.7+2.2*en);
      st.ring+=dt*(0.10+0.34*en);
      const bg=((shell&&getComputedStyle(shell).backgroundColor)||"").match(/[\d.]+/g)||[244,242,237];
      drawForm(gl,prog,px,st,bg);
      if(!frozen)raf=requestAnimationFrame(tick);
    };
    raf=requestAnimationFrame(tick);
    // A frozen form is drawn once; redraw it if the tab comes back from the background.
    const onVis=()=>{if(frozen&&!document.hidden){last=performance.now();raf=requestAnimationFrame(tick);}};
    document.addEventListener("visibilitychange",onVis);
    return()=>{cancelAnimationFrame(raf);document.removeEventListener("visibilitychange",onVis);gl.deleteProgram(prog.p);gl.deleteBuffer(prog.buf);};
  },[size,frozen]);
  if(fallback)return <SoundFormSVG valence={valence} eventfulness={eventfulness} size={size} frozen={frozen}/>;
  return <canvas ref={cvRef} aria-hidden="true" style={{width:size,height:size,display:"block",WebkitMaskImage:"radial-gradient(circle closest-side,#000 80%,transparent 100%)",maskImage:"radial-gradient(circle closest-side,#000 80%,transparent 100%)"}}/>;
}

// ─── Small form shown above the descriptor / source / information steps ───────
function FormBadge({valence,eventfulness}){
  return(
    <div style={{display:"flex",flexDirection:"column",alignItems:"center",marginBottom:"14px"}}>
      <SoundForm valence={valence} eventfulness={eventfulness} size={132} frozen/>
      <div style={{fontSize:"12px",color:SOFT,letterSpacing:"0.06em",marginTop:"-6px"}}>
        {QUAD_LABEL(valence,eventfulness)}
      </div>
    </div>
  );
}

// ─── Results: calendar and circumplex ─────────────────────────────────────────
const MIN_FOR_PLOT=30;    // Soundscapy advises against density plots below 30 assessments
const clamp1=v=>Math.max(-1,Math.min(1,Number(v)||0));
const dayKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const placeOf=e=>cleanLabel(e.location)||"No location";
const median=a=>{const b=[...a].sort((x,y)=>x-y),m=b.length>>1;return b.length%2?b[m]:(b[m-1]+b[m])/2;};
const capText={fontSize:"11px",letterSpacing:"0.12em",color:SOFT,textTransform:"uppercase"};

// Thumbnails: one shared WebGL canvas draws each frozen form once and hands it out as an
// image, so a month of entries does not need a WebGL context per day (browsers allow few).
const THUMBS=new Map();let thumbGL=null;
function formThumb(p,e,size){
  const dpr=Math.min(2,window.devicePixelRatio||1),px=Math.round(size*dpr);
  const key=`${p.toFixed(2)}|${e.toFixed(2)}|${px}`;
  if(THUMBS.has(key))return THUMBS.get(key);
  if(thumbGL===false)return null;
  try{
    if(thumbGL&&thumbGL.gl.isContextLost())thumbGL=null;
    if(!thumbGL){
      const cv=document.createElement("canvas");
      const gl=cv.getContext("webgl",{antialias:false,alpha:false,preserveDrawingBuffer:true});
      if(!gl)throw new Error("no webgl");
      thumbGL={cv,gl,prog:buildFormProgram(gl)};
    }
    const{cv,gl,prog}=thumbGL;
    if(cv.width!==px){cv.width=px;cv.height=px;}
    drawForm(gl,prog,px,{p,e,rot:1.3,breath:0,ring:0.2},[244,242,237]);   // same pose as the frozen form in the flow
    const url=cv.toDataURL("image/png");
    THUMBS.set(key,url);
    return url;
  }catch(err){thumbGL=false;return null;}
}
// The form fills only the middle of its image, so thumbnails are drawn larger and cropped to a circle.
const THUMB_ZOOM=1.45;
function FormThumb({p,e,size}){
  const big=Math.round(size*THUMB_ZOOM);
  const url=useMemo(()=>formThumb(clamp1(p),clamp1(e),big),[p,e,big]);
  if(!url)return <div style={{width:size,height:size,flexShrink:0}}><SoundFormSVG valence={clamp1(p)} eventfulness={clamp1(e)} size={size} frozen/></div>;
  return(
    <div style={{width:size,height:size,flexShrink:0,borderRadius:"50%",overflow:"hidden",position:"relative"}}>
      <img src={url} width={big} height={big} alt="" style={{display:"block",position:"absolute",left:(size-big)/2,top:(size-big)/2,maxWidth:"none"}}/>
    </div>
  );
}

function CalendarPanel({entries}){
  const byDay=useMemo(()=>{
    const m=new Map();
    for(const e of entries){
      const d=new Date(e.timestamp);if(isNaN(d))continue;
      const k=dayKey(d);if(!m.has(k))m.set(k,[]);m.get(k).push(e);
    }
    for(const a of m.values())a.sort((x,y)=>new Date(x.timestamp)-new Date(y.timestamp));
    return m;
  },[entries]);
  const latest=useMemo(()=>entries.reduce((a,e)=>{const d=new Date(e.timestamp);return !isNaN(d)&&(!a||d>a)?d:a;},null),[entries]);
  const today=new Date(),todayKey=dayKey(today);
  const start=latest||today;
  const[month,setMonth]=useState({y:start.getFullYear(),m:start.getMonth()});
  const[sel,setSel]=useState(latest?dayKey(latest):null);
  const first=new Date(month.y,month.m,1);
  const offset=(first.getDay()+6)%7,days=new Date(month.y,month.m+1,0).getDate(),weeks=Math.ceil((offset+days)/7);
  const prefix=`${month.y}-${String(month.m+1).padStart(2,"0")}-`;
  const keysInMonth=[...byDay.keys()].filter(k=>k.startsWith(prefix)).sort();
  const nInMonth=keysInMonth.reduce((n,k)=>n+byDay.get(k).length,0);
  const atNow=month.y>today.getFullYear()||(month.y===today.getFullYear()&&month.m>=today.getMonth());
  const go=step=>{
    const t=new Date(month.y,month.m+step,1);
    const p=`${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-`;
    const ks=[...byDay.keys()].filter(k=>k.startsWith(p)).sort();
    setMonth({y:t.getFullYear(),m:t.getMonth()});setSel(ks.length?ks[ks.length-1]:null);
  };
  const selList=sel&&sel.startsWith(prefix)?byDay.get(sel)||[]:[];
  const navBtn={width:"36px",height:"36px",borderRadius:"50%",border:`1px solid ${LINE_STRONG}`,background:CARD,color:INK,fontSize:"18px",lineHeight:1,cursor:"pointer",fontFamily:"inherit"};
  return(
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:"14px"}}>
        <button onClick={()=>go(-1)} aria-label="Previous month" style={navBtn}>‹</button>
        <div style={{textAlign:"center"}}>
          <div style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"24px",fontWeight:500,lineHeight:1.1}}>{first.toLocaleDateString("en-GB",{month:"long",year:"numeric"})}</div>
          <div style={{fontSize:"12px",color:SOFT,marginTop:"2px"}}>{nInMonth===0?"No assessments":`${nInMonth} ${nInMonth===1?"assessment":"assessments"}`}</div>
        </div>
        <button onClick={()=>{if(!atNow)go(1);}} aria-label="Next month" disabled={atNow} style={{...navBtn,opacity:atNow?0.35:1,cursor:atNow?"default":"pointer"}}>›</button>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:"3px"}}>
        {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(w=>(
          <div key={w} style={{...capText,fontSize:"10px",letterSpacing:"0.06em",textAlign:"center",paddingBottom:"4px"}}>{w}</div>
        ))}
        {Array.from({length:weeks*7},(_,i)=>{
          const d=i-offset+1;
          if(d<1||d>days)return <div key={i}/>;
          const date=new Date(month.y,month.m,d),k=dayKey(date),list=byDay.get(k)||[],last=list[list.length-1];
          const isSel=k===sel,isToday=k===todayKey,future=date>today;
          const base={padding:"4px 0 6px",borderRadius:"12px",textAlign:"center",border:isSel?`1.5px solid ${INK}`:"1.5px solid transparent",background:isSel?CARD_ON:"transparent",fontFamily:"inherit",color:INK,minWidth:0};
          const inner=(
            <>
              <div style={{fontSize:"11px",lineHeight:"14px",color:isToday?INK:SOFT,fontWeight:isToday?600:400,opacity:future?0.45:1,textDecoration:isToday?"underline":"none",textUnderlineOffset:"2px"}}>{d}</div>
              <div style={{height:"38px",display:"flex",alignItems:"center",justifyContent:"center",position:"relative"}}>
                {last&&<FormThumb p={last.valence} e={last.eventfulness} size={38}/>}
                {list.length>1&&<span style={{position:"absolute",right:"1px",bottom:"-4px",fontSize:"10px",fontWeight:600,color:CREAM,background:INK,borderRadius:"8px",padding:"0 4px",lineHeight:"14px"}}>{list.length}</span>}
              </div>
            </>
          );
          return list.length
            ?<button key={i} onClick={()=>setSel(k)} aria-pressed={isSel} aria-label={`${date.toLocaleDateString("en-GB",{day:"numeric",month:"long"})}, ${list.length} ${list.length===1?"assessment":"assessments"}`} style={{...base,cursor:"pointer"}}>{inner}</button>
            :<div key={i} style={base}>{inner}</div>;
        })}
      </div>
      {selList.length>0&&(
        <div style={{marginTop:"20px"}} data-day-detail="">
          <div style={{fontSize:"15px",fontWeight:500,marginBottom:"6px"}}>{new Date(selList[0].timestamp).toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"})}</div>
          {[...selList].reverse().map(e=>{
            const p=clamp1(e.valence),ev=clamp1(e.eventfulness);
            return(
              <div key={e.record_id} style={{display:"flex",gap:"12px",alignItems:"center",padding:"10px 0",borderTop:`1px solid ${LINE}`}}>
                <FormThumb p={p} e={ev} size={54}/>
                <div style={{minWidth:0}}>
                  <div style={{fontSize:"15px",fontWeight:500}}>{QUAD_LABEL(p,ev)}
                    <span style={{fontWeight:400,color:SOFT,fontSize:"13px"}}> · {new Date(e.timestamp).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"})}{e.location?` · ${e.location}`:""}</span>
                  </div>
                  {Array.isArray(e.descriptors)&&e.descriptors.length>0&&<div style={{fontSize:"13px",color:SOFT,marginTop:"2px",lineHeight:1.4}}>{e.descriptors.join(", ")}</div>}
                  {e.free_note&&<div style={{fontSize:"13px",color:INK,fontStyle:"italic",marginTop:"2px",lineHeight:1.4,overflowWrap:"anywhere"}}>"{e.free_note}"</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {entries.length===0&&<p style={{fontSize:"14px",color:SOFT,lineHeight:1.6,marginTop:"16px"}}>No assessments yet. Each assessment you save appears here as its form.</p>}
    </div>
  );
}

// Density in the style of Soundscapy's density plot: a Gaussian kernel density estimate,
// drawn as filled bands that each enclose a share of the assessments (95%, 85% … 15%).
const DENSITY_MASSES=[0.95,0.85,0.75,0.65,0.55,0.45,0.35,0.25,0.15];
function densityImage(pts,px){
  const n=pts.length,G=90;
  const sd=a=>{const m=a.reduce((s,v)=>s+v,0)/a.length;return Math.sqrt(a.reduce((s,v)=>s+(v-m)**2,0)/Math.max(1,a.length-1));};
  const f=Math.pow(n,-1/6);                                       // Scott's rule in two dimensions
  const hx=Math.max(0.05,sd(pts.map(q=>q.p))*f),hy=Math.max(0.05,sd(pts.map(q=>q.e))*f);
  const grid=new Float64Array(G*G);
  for(let gy=0;gy<G;gy++)for(let gx=0;gx<G;gx++){
    const p=-1+2*gx/(G-1),e=1-2*gy/(G-1);let sum=0;
    for(const q of pts){const a=(p-q.p)/hx,b=(e-q.e)/hy;sum+=Math.exp(-0.5*(a*a+b*b));}
    grid[gy*G+gx]=sum;
  }
  const sorted=Array.from(grid).sort((a,b)=>b-a),total=sorted.reduce((s,v)=>s+v,0);
  const levels=DENSITY_MASSES.map(m=>{let c=0;for(const v of sorted){c+=v;if(c>=m*total)return v;}return sorted[sorted.length-1];});
  const ramp=levels.map((_,k)=>{const t=0.12+0.62*k/(levels.length-1);return[244+(45-244)*t,242+(74-242)*t,237+(56-237)*t];});
  const cv=document.createElement("canvas");cv.width=px;cv.height=px;
  const ctx=cv.getContext("2d"),img=ctx.createImageData(px,px),d=img.data;
  for(let j=0;j<px;j++)for(let i=0;i<px;i++){
    const fx=(i+0.5)/px*(G-1),fy=(j+0.5)/px*(G-1),x0=Math.min(G-2,Math.floor(fx)),y0=Math.min(G-2,Math.floor(fy)),tx=fx-x0,ty=fy-y0;
    const v=(grid[y0*G+x0]*(1-tx)+grid[y0*G+x0+1]*tx)*(1-ty)+(grid[(y0+1)*G+x0]*(1-tx)+grid[(y0+1)*G+x0+1]*tx)*ty;
    let c=0;while(c<levels.length&&v>=levels[c])c++;
    if(c>0){const o=(j*px+i)*4,col=ramp[c-1];d[o]=col[0];d[o+1]=col[1];d[o+2]=col[2];d[o+3]=255;}
  }
  ctx.putImageData(img,0,0);
  return cv.toDataURL("image/png");
}

function SoundscapyPlot({points}){
  const S=272,x0=46,y0=8,W=x0+S+10,H=y0+S+42;
  const X=p=>x0+(p+1)/2*S,Y=e=>y0+(1-e)/2*S;
  const sig=points.map(q=>q.id).join(",");
  const img=useMemo(()=>densityImage(points,Math.round(S*Math.min(2,window.devicePixelRatio||1))),[sig]);
  const med={p:median(points.map(q=>q.p)),e:median(points.map(q=>q.e))};
  const[pick,setPick]=useState(null);
  const svgRef=useRef(null);
  const picked=points.find(q=>q.id===pick);
  const onTap=ev=>{
    const r=svgRef.current.getBoundingClientRect(),sx=(ev.clientX-r.left)*W/r.width,sy=(ev.clientY-r.top)*H/r.height;
    let best=null,bd=14;
    for(const q of points){const dd=Math.hypot(X(q.p)-sx,Y(q.e)-sy);if(dd<bd){bd=dd;best=q.id;}}
    setPick(best);
  };
  const halo={paintOrder:"stroke",stroke:CREAM,strokeWidth:3,strokeLinejoin:"round"};
  const ticks=[-1,-0.5,0,0.5,1];
  const shares=["Vibrant","Calm","Chaotic","Monotonous"].map(name=>{
    const n=points.filter(q=>name==="Vibrant"?q.p>=0&&q.e>=0:name==="Calm"?q.p>=0&&q.e<0:name==="Chaotic"?q.p<0&&q.e>=0:q.p<0&&q.e<0).length;
    return `${name} ${Math.round(n/points.length*100)}%`;
  });
  const sign=v=>(v>0?"+":"")+v.toFixed(2);
  return(
    <div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" onClick={onTap} role="img"
        aria-label={`Circumplex of ${points.length} assessments. Median pleasantness ${sign(med.p)}, eventfulness ${sign(med.e)}.`}
        style={{display:"block",cursor:"pointer",fontFamily:"'DM Sans',sans-serif"}}>
        <rect x={x0} y={y0} width={S} height={S} fill={CREAM}/>
        <image href={img} x={x0} y={y0} width={S} height={S} preserveAspectRatio="none"/>
        {ticks.map(t=>(
          <g key={t}>
            <line x1={X(t)} y1={y0} x2={X(t)} y2={y0+S} stroke={t===0?"rgba(42,38,32,0.45)":LINE} strokeWidth="1"/>
            <line x1={x0} y1={Y(t)} x2={x0+S} y2={Y(t)} stroke={t===0?"rgba(42,38,32,0.45)":LINE} strokeWidth="1"/>
            <text x={X(t)} y={y0+S+15} fontSize="10" fill={SOFT} textAnchor="middle">{t}</text>
            <text x={x0-7} y={Y(t)+3.5} fontSize="10" fill={SOFT} textAnchor="end">{t}</text>
          </g>
        ))}
        <rect x={x0} y={y0} width={S} height={S} fill="none" stroke={LINE_STRONG} strokeWidth="1"/>
        <text x={x0+6} y={y0+15} fontSize="10.5" fill={SOFT} style={halo}>Chaotic</text>
        <text x={x0+S-6} y={y0+15} fontSize="10.5" fill={SOFT} textAnchor="end" style={halo}>Vibrant</text>
        <text x={x0+6} y={y0+S-7} fontSize="10.5" fill={SOFT} style={halo}>Monotonous</text>
        <text x={x0+S-6} y={y0+S-7} fontSize="10.5" fill={SOFT} textAnchor="end" style={halo}>Calm</text>
        {points.map(q=>(
          <circle key={q.id} cx={X(q.p)} cy={Y(q.e)} r="3.2" fill={INK} fillOpacity="0.8" stroke={CREAM} strokeWidth="1.3"/>
        ))}
        <circle cx={X(med.p)} cy={Y(med.e)} r="6.5" fill="#ffffff" stroke={INK} strokeWidth="2.2"/>
        <text x={X(med.p)+(med.p>0.55?-10:10)} y={Y(med.e)+(med.e>0.8?14:-9)} fontSize="11" fontWeight="500" fill={INK} textAnchor={med.p>0.55?"end":"start"} style={halo}>Median</text>
        {picked&&<circle cx={X(picked.p)} cy={Y(picked.e)} r="8" fill="none" stroke={INK} strokeWidth="1.8"/>}
        <text x={x0+S/2} y={y0+S+33} fontSize="11" fill={SOFT} textAnchor="middle">ISO Pleasant</text>
        <text x={11} y={y0+S/2} fontSize="11" fill={SOFT} textAnchor="middle" transform={`rotate(-90 11 ${y0+S/2})`}>ISO Eventful</text>
      </svg>
      {picked?(
        <div data-picked="" style={{display:"flex",gap:"12px",alignItems:"center",marginTop:"8px",padding:"10px 12px",background:CARD,border:`1px solid ${LINE}`,borderRadius:"12px"}}>
          <FormThumb p={picked.p} e={picked.e} size={44}/>
          <div style={{fontSize:"13px",lineHeight:1.45,minWidth:0}}>
            <div style={{fontWeight:500,fontSize:"14px"}}>{QUAD_LABEL(picked.p,picked.e)}</div>
            <div style={{color:SOFT}}>{new Date(picked.entry.timestamp).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})} · {picked.place}</div>
          </div>
        </div>
      ):(
        <div style={{fontSize:"12px",color:SOFT,marginTop:"6px",lineHeight:1.5}}>Tap a dot to see that assessment. Darker areas hold more assessments.</div>
      )}
      <div style={{fontSize:"13px",color:INK,marginTop:"12px",lineHeight:1.6}}>
        {points.length} assessments · median pleasant {sign(med.p)}, eventful {sign(med.e)}
        <div style={{color:SOFT}}>{shares.join(" · ")}</div>
      </div>
    </div>
  );
}

function CircumplexPanel({entries}){
  const pts=useMemo(()=>entries.map(e=>({id:e.record_id,p:clamp1(e.valence),e:clamp1(e.eventfulness),place:placeOf(e),entry:e})),[entries]);
  const places=useMemo(()=>{
    const m=new Map();for(const q of pts)m.set(q.place,(m.get(q.place)||0)+1);
    return[...m.entries()].sort((a,b)=>b[1]-a[1]);
  },[pts]);
  const[place,setPlace]=useState("all");
  const sel=place==="all"?pts:pts.filter(q=>q.place===place);
  const enough=sel.length>=MIN_FOR_PLOT;
  return(
    <div>
      {places.length>1&&(
        <div style={{display:"flex",flexWrap:"wrap",gap:"8px",marginBottom:"14px"}}>
          <button onClick={()=>setPlace("all")} style={pillStyle(place==="all")}>All · {pts.length}</button>
          {places.map(([name,n])=><button key={name} onClick={()=>setPlace(name)} style={pillStyle(place===name)}>{name} · {n}</button>)}
        </div>
      )}
      {enough?<SoundscapyPlot key={place} points={sel}/>:(
        <div data-not-enough="" style={{background:CARD,border:`1px solid ${LINE_STRONG}`,borderRadius:"14px",padding:"18px"}}>
          <div style={{fontSize:"16px",fontWeight:500,marginBottom:"6px"}}>Not enough data yet</div>
          <div style={{fontSize:"14px",color:SOFT,lineHeight:1.6}}>
            The circumplex appears once there are {MIN_FOR_PLOT} assessments{place==="all"?"":` for ${place}`}. So far: {sel.length}.
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={MIN_FOR_PLOT} aria-valuenow={sel.length} style={{height:"6px",borderRadius:"3px",background:"rgba(45,74,56,0.16)",margin:"14px 0 10px",overflow:"hidden"}}>
            <div style={{height:"100%",width:`${Math.min(100,sel.length/MIN_FOR_PLOT*100)}%`,background:GREEN,borderRadius:"3px"}}/>
          </div>
          <div style={{fontSize:"12px",color:SOFT,lineHeight:1.5}}>Fewer assessments give a pattern that says more about chance than about the space. Soundscapy, the analysis method behind this view, uses the same minimum.</div>
        </div>
      )}
    </div>
  );
}

function ResultsView({entries,onBack}){
  const[tab,setTab]=useState("calendar");
  const seg=on=>({flex:1,padding:"9px 10px",borderRadius:"100px",border:"none",cursor:"pointer",fontFamily:"'DM Sans',sans-serif",fontSize:"14px",background:on?INK:"transparent",color:on?CREAM:INK,transition:"background 0.2s"});
  return(
    <div style={{width:"100%",maxWidth:"380px",animation:"ss-fade 0.3s ease both"}}>
      <div style={{...capText,marginBottom:"10px"}}>Your results</div>
      <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"34px",fontWeight:400,lineHeight:1.15,margin:"0 0 6px"}}>Your assessments</h1>
      <p style={{color:SOFT,fontSize:"14px",lineHeight:1.6,margin:"0 0 18px"}}>{entries.length} saved on this device.</p>
      <div role="tablist" style={{display:"flex",gap:"4px",padding:"4px",background:CARD,border:`1px solid ${LINE_STRONG}`,borderRadius:"100px",marginBottom:"20px"}}>
        <button role="tab" aria-selected={tab==="calendar"} onClick={()=>setTab("calendar")} style={seg(tab==="calendar")}>Calendar</button>
        <button role="tab" aria-selected={tab==="circumplex"} onClick={()=>setTab("circumplex")} style={seg(tab==="circumplex")}>Circumplex</button>
      </div>
      {tab==="calendar"?<CalendarPanel entries={entries}/>:<CircumplexPanel entries={entries}/>}
      <button onClick={onBack} style={{...sBtnStyle,padding:"12px 22px",marginTop:"26px"}}>← Back</button>
    </div>
  );
}

// ─── Descriptor step ──────────────────────────────────────────────────────────
function DescriptorStep({valence,eventfulness,descriptors,setDescriptors,accent,onBack,onNext}){
  const[expanded,setExpanded]=useState(false);
  const cloudWords=useMemo(()=>selectWords(valence,eventfulness,12),[valence,eventfulness]);
  const toggleD=d=>setDescriptors(p=>p.includes(d)?p.filter(x=>x!==d):[...p,d]);

  return(
    <div style={{width:"100%",maxWidth:"380px",animation:"ss-fade 0.3s ease both"}}>
      <FormBadge valence={valence} eventfulness={eventfulness}/>
      <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",marginBottom:"16px",gap:"8px"}}>
        <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"26px",fontWeight:500,lineHeight:1.25,margin:0}}>
          What best describes this soundscape?
        </h2>
        <InfoBubble text="By identifying the acoustic qualities you notice, you can build a more precise picture of how this environment affects you over time."/>
      </div>
      <div style={{height:"1px",background:LINE,marginBottom:"18px"}}/>

      {/* Word cloud */}
      <div style={{display:"flex",flexWrap:"wrap",gap:"8px",marginBottom:"16px"}}>
        {cloudWords.map((w,i)=>(
          <button key={w} onClick={()=>toggleD(w)}
            style={{...pillStyle(descriptors.includes(w)),animation:`word-in 0.2s ease ${i*0.03}s both`}}>
            {w}
          </button>
        ))}
      </div>

      {/* Show more */}
      <button onClick={()=>setExpanded(x=>!x)} style={{
        background:"none",border:"none",cursor:"pointer",padding:"4px 0 4px 1px",
        color:SOFT,fontSize:"13px",fontFamily:"'DM Sans',sans-serif",
        display:"flex",alignItems:"center",gap:"4px",textDecoration:"underline",textUnderlineOffset:"3px",
        marginBottom:expanded?"0":"24px",
      }}>
        {expanded?"Show less":"Show more"}
      </button>

      {/* Scrollable full list */}
      {expanded&&(
        <div style={{marginBottom:"24px",marginTop:"10px",animation:"ss-fade 0.18s ease both"}}>
          <div className="ss-scroll" style={{
            maxHeight:"240px",overflowY:"auto",background:CARD,
            border:`1px solid ${LINE}`,borderRadius:"12px",
          }}>
            {ALL_WORDS_SORTED.map((word,i)=>{
              const checked=descriptors.includes(word);
              const inCloud=cloudWords.includes(word);
              return(
                <div key={word} onClick={()=>toggleD(word)} style={{
                  display:"flex",alignItems:"center",gap:"12px",padding:"10px 16px",cursor:"pointer",
                  borderBottom:i<ALL_WORDS_SORTED.length-1?`1px solid ${LINE}`:"none",
                  background:checked?CARD_ON:"transparent",transition:"background 0.12s",
                }}>
                  <div style={{
                    width:"17px",height:"17px",borderRadius:"5px",flexShrink:0,
                    border:checked?`2px solid ${accent}`:`2px solid ${LINE_STRONG}`,
                    background:checked?accent:"transparent",
                    display:"flex",alignItems:"center",justifyContent:"center",transition:"all 0.15s",
                  }}>
                    {checked&&<span style={{color:"white",fontSize:"10px",fontWeight:700,lineHeight:1}}>✓</span>}
                  </div>
                  <span style={{
                    fontSize:"14px",transition:"color 0.15s",
                    color:checked||inCloud?INK:SOFT,
                    fontWeight:checked||inCloud?500:400,
                  }}>{word}</span>
                  {inCloud&&!checked&&<div style={{marginLeft:"auto",width:"6px",height:"6px",borderRadius:"50%",background:accent,flexShrink:0}}/>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{display:"flex",gap:"10px"}}>
        <button onClick={onBack} aria-label="Back" style={{...sBtnStyle,flex:"0 0 72px"}}>←</button>
        <button onClick={onNext} style={{...pBtnStyle(accent),flex:1}}>
          {descriptors.length>0?`${descriptors.length} selected · Next →`:"Skip →"}
        </button>
      </div>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function SoundscapeApp(){
  const[step,setStep]=useState(0);
  const[assessType,setAssessType]=useState(null);
  const[valence,setValence]=useState(0);
  const[eventfulness,setEventfulness]=useState(0);
  const[descriptors,setDescriptors]=useState([]);
  const[freeNote,setFreeNote]=useState('');
  const[sources,setSources]=useState([]);
  const[infoValue,setInfoValue]=useState(null);
  const[saved,setSaved]=useState(false);
  const[entryCount,setEntryCount]=useState(0);
  const[place,setPlace]=useState(URL_PRESET.location);    // location label for this assessment
  const[view,setView]=useState(null);                     // null = assessment flow · "consent" · "data" · "privacy"
  const[consentFrom,setConsentFrom]=useState("begin");    // where the consent question was opened from
  const[privacyFrom,setPrivacyFrom]=useState("data");     // where "back" from the privacy notice goes
  const[consentChoice,setConsentChoice]=useState(null);
  const[confirmStop,setConfirmStop]=useState(false);
  const[,setTick]=useState(0);
  const refresh=()=>{setTick(t=>t+1);setEntryCount(loadEntries().length);};

  useEffect(()=>{
    const link=document.createElement("link");
    link.rel="stylesheet";
    link.href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;1,400&family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500&display=swap";
    document.head.appendChild(link);
    setEntryCount(migrateEntries().length);
    // Upload anything that is waiting: now, when the connection returns, and when the app comes back to the front.
    const kick=()=>{runSync(refresh);};
    const onVisible=()=>{if(!document.hidden)kick();};
    kick();
    window.addEventListener("online",kick);
    document.addEventListener("visibilitychange",onVisible);
    return()=>{window.removeEventListener("online",kick);document.removeEventListener("visibilitychange",onVisible);};
  },[]);

  // Save automatically when the last screen is reached
  useEffect(()=>{if(step===7)saveEntry();},[step]);

  const toggleS=s=>setSources(p=>p.includes(s)?p.filter(x=>x!==s):[...p,s]);
  const savedRef=useRef(false);
  const saveEntry=()=>{
    if(savedRef.current)return;savedRef.current=true;
    const entry={
      id:Date.now(),record_id:uuid(),timestamp:new Date().toISOString(),
      assessment_type:assessType,valence:+valence.toFixed(2),eventfulness:+eventfulness.toFixed(2),
      descriptors,sources,information_value:infoValue,quadrant:QUAD_LABEL(valence,eventfulness),
      free_note:freeNote,                                   // stays on this device; never uploaded
      location:cleanLabel(place)||null,session:URL_PRESET.session||null,
      input_method:"direct_2d_slider",app_version:APP_VERSION,
    };
    const all=loadEntries();all.push(entry);
    if(!LS.set("ss_data",all))return;                       // storage full or blocked: the Done screen says so
    setSaved(true);setEntryCount(all.length);
    rememberLocation(entry.location);
    runSync(refresh);
  };
  const reset=()=>{savedRef.current=false;setPlace(URL_PRESET.location);setStep(0);setAssessType(null);setValence(0);setEventfulness(0);setDescriptors([]);setFreeNote('');setSources([]);setInfoValue(null);setSaved(false);};

  // ── Sharing (only active when the settings at the top of this file are filled in) ──
  const begin=()=>{
    if(SHARING_READY&&!consentAnswered()){setConsentChoice(null);setConsentFrom("begin");setView("consent");}
    else setStep(1);
  };
  const answerConsent=()=>{
    if(!consentChoice)return;
    const before=getConsent();
    LS.set("ss_consent",{status:consentChoice,version:SETTINGS.CONSENT_VERSION,at:new Date().toISOString()});
    // Saying no after an earlier yes is a withdrawal: what was shared gets deleted.
    if(consentChoice==="declined"&&before&&before.status==="granted")setSync({pendingDelete:true});
    runSync(refresh);
    if(consentFrom==="data")setView("data");else{setView(null);setStep(1);}
  };
  const stopSharing=()=>{
    LS.set("ss_consent",{status:"declined",version:SETTINGS.CONSENT_VERSION,at:new Date().toISOString()});
    setSync({pendingDelete:true});
    setConfirmStop(false);
    runSync(refresh);
    refresh();
  };
  // Figures for the "Your data" and consent screens
  const mine=view?validEntries():[];
  const nShared=mine.filter(e=>e.synced_at).length,nSkipped=mine.filter(e=>!e.synced_at&&e.sync_skip).length,nWaiting=mine.length-nShared-nSkipped;
  const syncState=view?getSync():{};
  const sharing=sharingOn();
  const shareLine=syncState.pendingDelete?"Your shared entries will be deleted from the research database as soon as this device is online."
    :!sharing?"Nothing is shared. Your assessments stay on this device."
    :mine.length===0?"New assessments will be shared."
    :nWaiting>0?`${nShared} of ${mine.length} shared · ${nWaiting} waiting to upload.`
    :`${nShared} of ${mine.length} shared.`+(nSkipped>0?` ${nSkipped} could not be shared.`:"");
  const syncErr=syncState.lastError;
  const problemText=!syncErr?"":syncErr.status===0?"No connection to the research database right now. The app will try again."
    :syncErr.status===-1?"This device's storage is full or blocked."
    :syncErr.status===401||syncErr.status===403?"The research database refused the request."
    :syncErr.status===404?"The research database was not found."
    :"The research database returned an error.";
  const problemDetail=!syncErr?"":(syncErr.status>0?`HTTP ${syncErr.status} · `:"")+(syncErr.code?`${syncErr.code} · `:"")+syncErr.message;
  const recentPlaces=step===1?getRecentLocations():[];

  // Background: neutral cream until the sliders, then a light quadrant tint
  const bg = step < 2 ? CREAM
    : step === 2 ? quadColor(valence, 0, QUAD_BG)
    : quadColor(valence, eventfulness, QUAD_BG);

  // Accent: brand green until the sliders, then the (dark) quadrant accent
  const accentArr=step>=2?quadAccentArr(valence,step>=3?eventfulness:0):[45,74,56];
  const accent=toCSS(accentArr);

  const TOTAL=5;
  const progress=step<=1?0:Math.min(((step-2)/TOTAL)*100,100);
  const stripV=`linear-gradient(to right,${toCSS(QUAD_ACCENT.chaotic)},${toCSS(QUAD_ACCENT.monotonous)},${toCSS(QUAD_ACCENT.calm)},${toCSS(QUAD_ACCENT.vibrant)})`;
  const stripE=`linear-gradient(to right,${toCSS(QUAD_ACCENT.monotonous)},${toCSS(QUAD_ACCENT.calm)},${toCSS(QUAD_ACCENT.chaotic)},${toCSS(QUAD_ACCENT.vibrant)})`;

  const shell={minHeight:"100vh",background:bg,transition:"background 0.6s ease",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"28px 20px 52px",fontFamily:"'DM Sans',sans-serif",color:INK,boxSizing:"border-box"};
  const card={width:"100%",maxWidth:"380px",animation:"ss-fade 0.3s ease both"};
  const capStyle={fontSize:"11px",letterSpacing:"0.12em",color:SOFT,textTransform:"uppercase"};
  const lbl=t=><div style={{...capStyle,marginBottom:"10px"}}>{t}</div>;
  const pBtn=pBtnStyle, sBtn=sBtnStyle, pill=pillStyle;

  return(
    <div style={shell} data-ss-shell="">
      <style>{`
        @keyframes ss-fade{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
        @keyframes done-fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
        @keyframes done-form{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}
        @keyframes done-track{from{opacity:0;letter-spacing:.26em;padding-left:.26em}to{opacity:1;letter-spacing:.14em;padding-left:.14em}}
        @keyframes done-ring{from{opacity:.45;transform:scale(.42)}to{opacity:0;transform:scale(1.35)}}
        @media (prefers-reduced-motion: reduce){.done-anim,.done-anim *{animation:none!important}.done-anim .done-ring{display:none}}
        @keyframes word-in{from{opacity:0;transform:scale(0.85)}to{opacity:1;transform:scale(1)}}
        input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:4px;border-radius:2px;outline:none;cursor:pointer;background:rgba(42,38,32,0.22)}
        input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;border-radius:50%;background:white;border:1px solid rgba(42,38,32,0.25);box-shadow:0 2px 10px rgba(42,38,32,0.25);cursor:grab;transition:transform 0.1s}
        input[type=range]::-moz-range-thumb{width:28px;height:28px;border-radius:50%;background:white;border:1px solid rgba(42,38,32,0.25);box-shadow:0 2px 10px rgba(42,38,32,0.25);cursor:grab}
        input[type=range]:active::-webkit-slider-thumb{cursor:grabbing;transform:scale(1.12)}
        input::placeholder{color:${SOFT};opacity:1}
        .ss-scroll::-webkit-scrollbar{width:3px}
        .ss-scroll::-webkit-scrollbar-track{background:transparent}
        .ss-scroll::-webkit-scrollbar-thumb{background:rgba(42,38,32,0.25);border-radius:2px}
      `}</style>

      {step>=2&&step<7&&(
        <div style={{width:"100%",maxWidth:"380px",marginBottom:"28px"}}>
          <div style={{height:"3px",background:"rgba(42,38,32,0.12)",borderRadius:"2px"}}>
            <div style={{height:"100%",width:`${progress}%`,background:accent,borderRadius:"2px",transition:"width 0.4s ease,background 0.5s ease"}}/>
          </div>
          <div style={{...capStyle,marginTop:"8px"}}>
            Step {step-1} of {TOTAL} · {assessType==="moment"?"Momentary":"Space"}
          </div>
        </div>
      )}

      {/* ── Welcome ── */}
      {step===0&&!view&&(
        <div style={{...card,maxWidth:"360px"}} key="s0">
          {/* Decorative wave mark */}
          <div style={{marginBottom:"36px"}}>
            <svg width="48" height="32" viewBox="0 0 48 32" fill="none">
              <path d="M2 24 C8 8, 16 8, 24 16 S40 24, 46 8" stroke="#5a8a6a" strokeWidth="2.5" strokeLinecap="round" fill="none"/>
              <path d="M2 30 C8 14, 16 14, 24 22 S40 30, 46 14" stroke="#5a8a6a" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.4"/>
            </svg>
          </div>
          <div style={{...capStyle,marginBottom:"14px",fontWeight:500}}>Soundscape Assessment</div>
          <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"46px",fontWeight:400,lineHeight:1.08,marginBottom:"20px",color:INK}}>
            How does<br/><em>this space</em><br/>sound?
          </h1>
          <p style={{color:SOFT,fontSize:"15px",lineHeight:1.7,marginBottom:"48px",maxWidth:"290px"}}>
            A perceptual assessment of the acoustic environment. Takes about 60 seconds.
          </p>
          {(entryCount>0||SHARING_READY)&&(
            <div style={{marginBottom:"16px",fontSize:"13px",color:SOFT,letterSpacing:"0.02em",display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:"12px"}}>
              <span>{entryCount>0?`${entryCount} ${entryCount===1?"entry":"entries"} saved`:""}</span>
              <button onClick={()=>{setConfirmStop(false);setView("data");}} style={linkBtnStyle}>Your data</button>
            </div>
          )}
          <button onClick={begin} style={{
            width:"100%",padding:"16px 20px",borderRadius:"100px",fontSize:"15px",
            cursor:"pointer",fontFamily:"'DM Sans',sans-serif",letterSpacing:"0.04em",
            background:GREEN,border:"none",color:"white",transition:"opacity 0.2s",
            fontWeight:500,
          }}>Begin →</button>
          {entryCount>0&&(
            <button onClick={()=>setView("results")} style={{...sBtn,width:"100%",marginTop:"10px",borderRadius:"100px",padding:"15px 20px",fontSize:"15px"}}>Your results</button>
          )}
        </div>
      )}

      {/* ── Consent question (shown once per consent version, and only when sharing is set up) ── */}
      {view==="consent"&&(
        <div style={card} key="v-consent">
          {lbl("Before you start")}
          <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"32px",fontWeight:400,lineHeight:1.15,marginBottom:"10px"}}>Share your assessments for research?</h1>
          <p style={{color:SOFT,fontSize:"14px",lineHeight:1.65,marginBottom:"20px"}}>
            Your assessments are always saved on this device. If you agree, a copy also goes to {SETTINGS.CONTROLLER}, to study how spaces sound and to improve acoustic design.
          </p>
          {[{id:"granted",title:"Share for research",sub:"Your ratings, chosen words and sound sources, the location label and the time. No name, no contact details, never your notes."},
            {id:"declined",title:"Keep on this device only",sub:"Nothing is sent. The app works the same."}].map(o=>{
            const on=consentChoice===o.id;
            return(
              <div key={o.id} onClick={()=>setConsentChoice(o.id)} role="radio" aria-checked={on} style={{background:on?CARD_ON:CARD,border:on?`2px solid ${accent}`:`1px solid ${LINE_STRONG}`,borderRadius:"14px",padding:on?"15px 17px":"16px 18px",marginBottom:"12px",cursor:"pointer",transition:"all 0.2s",display:"flex",alignItems:"center",gap:"14px"}}>
                <div style={{width:"12px",height:"12px",borderRadius:"50%",flexShrink:0,boxSizing:"border-box",background:on?accent:"transparent",border:on?"none":`2px solid ${LINE_STRONG}`}}/>
                <div>
                  <div style={{fontSize:"16px",fontWeight:500,marginBottom:"2px"}}>{o.title}</div>
                  <div style={{fontSize:"13px",color:SOFT,lineHeight:1.5}}>{o.sub}</div>
                </div>
              </div>
            );
          })}
          <p style={{fontSize:"13px",color:SOFT,lineHeight:1.6,margin:"14px 0 6px"}}>
            You can change this at any time under Your data. Stopping also deletes what you shared.
            {nWaiting>0?` Sharing includes the ${nWaiting} ${nWaiting===1?"assessment":"assessments"} already saved on this device.`:""}
          </p>
          <button onClick={()=>{setPrivacyFrom("consent");setView("privacy");}} style={linkBtnStyle}>Read the privacy notice</button>
          <div style={{marginTop:"22px",display:"flex",gap:"10px"}}>
            <button onClick={()=>setView(consentFrom==="data"?"data":null)} aria-label="Back" style={{...sBtn,flex:"0 0 72px"}}>←</button>
            <button onClick={answerConsent} style={{...pBtn(accent,consentChoice?1:0.4),flex:1}}>Continue →</button>
          </div>
        </div>
      )}

      {/* ── Privacy notice ── */}
      {view==="privacy"&&(
        <div style={card} key="v-privacy">
          {lbl("Privacy notice")}
          <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"32px",fontWeight:400,lineHeight:1.15,marginBottom:"18px"}}>What happens with your data</h1>
          {PRIVACY_SECTIONS.map(([heading,text])=>(
            <div key={heading} style={{marginBottom:"16px"}}>
              <div style={{fontSize:"14px",fontWeight:500,marginBottom:"3px"}}>{heading}</div>
              <div style={{fontSize:"14px",color:SOFT,lineHeight:1.65}}>{text}</div>
            </div>
          ))}
          {SHARING_READY&&<div style={{fontSize:"12px",color:SOFT}}>Version {SETTINGS.CONSENT_VERSION}</div>}
          <div style={{marginTop:"20px"}}>
            <button onClick={()=>setView(privacyFrom)} style={{...sBtn,padding:"12px 22px"}}>← Back</button>
          </div>
        </div>
      )}

      {/* ── Your data ── */}
      {view==="data"&&(
        <div style={card} key="v-data">
          {lbl("Your data")}
          <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"34px",fontWeight:400,lineHeight:1.15,marginBottom:"8px"}}>On this device</h1>
          <p style={{color:SOFT,fontSize:"14px",lineHeight:1.65,marginBottom:"22px"}}>
            {mine.length===0?"No assessments saved yet.":`${mine.length} ${mine.length===1?"assessment is":"assessments are"} saved in this browser.`}
          </p>
          {SHARING_READY&&(
            <div style={{background:CARD,border:`1px solid ${LINE_STRONG}`,borderRadius:"14px",padding:"16px 18px",marginBottom:"16px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:"6px"}}>
                <div style={{fontSize:"16px",fontWeight:500}}>Sharing for research</div>
                <div style={{...capStyle,color:sharing?accent:SOFT,fontWeight:500}}>{sharing?"On":"Off"}</div>
              </div>
              <div style={{fontSize:"13px",color:SOFT,lineHeight:1.6}}>{shareLine}</div>
              {syncErr&&(sharing||syncState.pendingDelete)&&(
                <div style={{fontSize:"12px",color:SOFT,lineHeight:1.5,marginTop:"8px",wordBreak:"break-word"}}>
                  {problemText} ({problemDetail})
                </div>
              )}
              {sharing&&confirmStop&&(
                <div style={{fontSize:"13px",color:INK,lineHeight:1.55,marginTop:"12px"}}>
                  This removes your shared entries from the research database. They stay on this device.
                </div>
              )}
              <div style={{marginTop:"14px",display:"flex",flexWrap:"wrap",gap:"8px"}}>
                {sharing&&!confirmStop&&<button onClick={()=>setConfirmStop(true)} style={smallBtnStyle}>Stop sharing and delete what I shared</button>}
                {sharing&&confirmStop&&<button onClick={stopSharing} style={{...smallBtnStyle,background:INK,color:CREAM,border:"1px solid transparent"}}>Yes, stop and delete</button>}
                {sharing&&confirmStop&&<button onClick={()=>setConfirmStop(false)} style={smallBtnStyle}>Cancel</button>}
                {!sharing&&<button onClick={()=>{setConsentChoice(null);setConsentFrom("data");setView("consent");}} style={smallBtnStyle}>Share for research…</button>}
                {((sharing&&!confirmStop&&(nWaiting>0||nSkipped>0||syncErr))||syncState.pendingDelete)&&<button onClick={()=>retrySync(refresh)} style={smallBtnStyle}>Try again</button>}
              </div>
            </div>
          )}
          <div style={{display:"flex",flexDirection:"column",alignItems:"flex-start",gap:"4px",marginBottom:"26px"}}>
            {mine.length>0&&<button onClick={downloadCsv} style={linkBtnStyle}>Download my entries (CSV)</button>}
            <button onClick={()=>{setPrivacyFrom("data");setView("privacy");}} style={linkBtnStyle}>Privacy notice</button>
          </div>
          <button onClick={()=>setView(null)} style={{...sBtn,padding:"12px 22px"}}>← Back</button>
        </div>
      )}

      {/* ── Results: calendar of forms, and the circumplex once there are enough entries ── */}
      {view==="results"&&<ResultsView entries={mine} onBack={()=>setView(null)}/>}

      {/* ── Type ── */}
      {step===1&&(
        <div style={card} key="s1">
          {lbl("Assessment type")}
          <h1 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"34px",fontWeight:400,lineHeight:1.15,marginBottom:"8px"}}>What are you<br/>assessing?</h1>
          <p style={{color:SOFT,fontSize:"14px",lineHeight:1.65,marginBottom:"28px"}}>Choose what this assessment captures.</p>
          {[{id:"moment",icon:"◎",title:"Momentary",sub:"How this space sounds right now"},{id:"space",icon:"⊡",title:"Space",sub:"How this space generally sounds"}].map(t=>(
            <div key={t.id} onClick={()=>setAssessType(t.id)} style={{background:assessType===t.id?CARD_ON:CARD,border:assessType===t.id?`2px solid ${accent}`:`1px solid ${LINE_STRONG}`,borderRadius:"14px",padding:assessType===t.id?"17px 19px":"18px 20px",marginBottom:"12px",cursor:"pointer",transition:"all 0.2s",display:"flex",alignItems:"center",gap:"16px"}}>
              <div style={{fontSize:"22px",color:SOFT}}>{t.icon}</div>
              <div style={{flex:1}}>
                <div style={{fontSize:"16px",fontWeight:500,marginBottom:"2px"}}>{t.title}</div>
                <div style={{fontSize:"13px",color:SOFT}}>{t.sub}</div>
              </div>
              {assessType===t.id&&<div style={{color:accent,fontSize:"16px"}}>✓</div>}
            </div>
          ))}
          <div style={{...capStyle,margin:"22px 0 8px"}}>Location · optional</div>
          <div style={{display:"flex",alignItems:"center",gap:"10px",background:CARD_ON,border:`1px solid ${LINE_STRONG}`,borderRadius:"100px",padding:"10px 16px"}}>
            <input type="text" value={place} maxLength={80} onChange={e=>setPlace(e.target.value)}
              placeholder="e.g. Ward A3, waiting room" aria-label="Location"
              style={{background:"transparent",border:"none",outline:"none",color:INK,fontSize:"16px",fontFamily:"'DM Sans',sans-serif",flex:1,minWidth:0}}/>
            {place&&(
              <button onClick={()=>setPlace("")} aria-label="Clear location" style={{background:"none",border:"none",cursor:"pointer",color:SOFT,fontSize:"18px",padding:"0",lineHeight:1}}>×</button>
            )}
          </div>
          {recentPlaces.length>0&&(
            <div style={{display:"flex",flexWrap:"wrap",gap:"8px",marginTop:"10px"}}>
              {recentPlaces.map(r=>(
                <button key={r} onClick={()=>setPlace(r)} style={pill(cleanLabel(place).toLowerCase()===r.toLowerCase())}>{r}</button>
              ))}
            </div>
          )}
          <div style={{fontSize:"12px",color:SOFT,marginTop:"10px",lineHeight:1.5}}>
            Name the place, not a person.{URL_PRESET.session?` Session: ${URL_PRESET.session}.`:""}
          </div>
          <div style={{marginTop:"24px",display:"flex",gap:"10px"}}>
            <button onClick={()=>setStep(0)} aria-label="Back" style={{...sBtn,flex:"0 0 72px"}}>←</button>
            <button onClick={()=>{if(assessType)setStep(2);}} style={{...pBtn(accent,assessType?1:0.4),flex:1}}>Next →</button>
          </div>
        </div>
      )}

      {/* ── Valence ── */}
      {step===2&&(
        <div style={card} key="s2">
          {lbl("Valence · Pleasantness")}
          <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"30px",fontWeight:400,lineHeight:1.2,marginBottom:"10px"}}>How does this soundscape feel?</h2>
          <div style={{display:"flex",justifyContent:"center",margin:"2px 0 -6px"}}>
            <SoundForm valence={valence} eventfulness={0} size={250}/>
          </div>
          <div style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"36px",fontWeight:500,color:accent,transition:"color 0.45s",marginBottom:"4px",lineHeight:1.1,textAlign:"center"}}>{VALENCE_LABEL(valence)}</div>
          <div style={{fontSize:"12px",color:SOFT,marginBottom:"26px",textAlign:"center"}}>{valence>0?"+":""}{(valence*100).toFixed(0)} / 100</div>
          <input type="range" min="-100" max="100" aria-label="Pleasantness" value={Math.round(valence*100)} onChange={e=>setValence(e.target.value/100)} style={{marginBottom:"10px"}}/>
          <div style={{height:"3px",borderRadius:"2px",background:stripV,opacity:0.7,marginBottom:"8px"}}/>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:"12px",color:SOFT,marginBottom:"44px",letterSpacing:"0.02em"}}><span>Very unpleasant</span><span>Very pleasant</span></div>
          <div style={{display:"flex",gap:"10px"}}>
            <button onClick={()=>setStep(1)} aria-label="Back" style={{...sBtn,flex:"0 0 72px"}}>←</button>
            <button onClick={()=>setStep(3)} style={{...pBtn(accent),flex:1}}>Next →</button>
          </div>
        </div>
      )}

      {/* ── Eventfulness ── */}
      {step===3&&(
        <div style={card} key="s3">
          {lbl("Eventfulness · Activity")}
          <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"30px",fontWeight:400,lineHeight:1.2,marginBottom:"10px"}}>How active is this soundscape?</h2>
          <div style={{display:"flex",justifyContent:"center",margin:"2px 0 -6px"}}>
            <SoundForm valence={valence} eventfulness={eventfulness} size={250}/>
          </div>
          <div style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"36px",fontWeight:500,color:accent,transition:"color 0.45s",marginBottom:"4px",lineHeight:1.1,textAlign:"center"}}>{EVENT_LABEL(eventfulness)}</div>
          <div style={{fontSize:"12px",color:SOFT,marginBottom:"26px",textAlign:"center"}}>{QUAD_LABEL(valence,eventfulness)} · {eventfulness>0?"+":""}{(eventfulness*100).toFixed(0)} / 100</div>
          <input type="range" min="-100" max="100" aria-label="Eventfulness" value={Math.round(eventfulness*100)} onChange={e=>setEventfulness(e.target.value/100)} style={{marginBottom:"10px"}}/>
          <div style={{height:"3px",borderRadius:"2px",background:stripE,opacity:0.7,marginBottom:"8px"}}/>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:"12px",color:SOFT,marginBottom:"44px",letterSpacing:"0.02em"}}><span>Very uneventful</span><span>Very eventful</span></div>
          <div style={{display:"flex",gap:"10px"}}>
            <button onClick={()=>setStep(2)} aria-label="Back" style={{...sBtn,flex:"0 0 72px"}}>←</button>
            <button onClick={()=>setStep(4)} style={{...pBtn(accent),flex:1}}>Next →</button>
          </div>
        </div>
      )}

      {/* ── Descriptors ── */}
      {step===4&&(
        <DescriptorStep key="s4"
          valence={valence} eventfulness={eventfulness}
          descriptors={descriptors} setDescriptors={setDescriptors}
          accent={accent}
          onBack={()=>setStep(3)} onNext={()=>setStep(5)}/>
      )}

      {/* ── Sources ── */}
      {step===5&&(
        <div style={card} key="s5">
          <FormBadge valence={valence} eventfulness={eventfulness}/>
          <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",marginBottom:"6px",gap:"8px"}}>
            <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"26px",fontWeight:500,lineHeight:1.25,margin:0}}>
              What sounds stand out?
            </h2>
            <InfoBubble text="Which sounds are most prominent here? Linking sources to your rating helps reveal what's driving the experience."/>
          </div>
          {descriptors.length>0&&(
            <div style={{fontSize:"13px",color:SOFT,marginBottom:"12px",lineHeight:1.4}}>
              {descriptors.join(", ")}
            </div>
          )}
          <div style={{height:"1px",background:LINE,marginBottom:"18px"}}/>
          <div style={{display:"flex",flexWrap:"wrap",gap:"8px",marginBottom:"36px"}}>
            {SOURCES.map((s,i)=>(
              <button key={s.id} onClick={()=>toggleS(s.id)}
                style={{...pill(sources.includes(s.id)),animation:`word-in 0.15s ease ${i*0.03}s both`}}>
                {s.label}
              </button>
            ))}
          </div>
          {sources.length>0&&(
            <div style={{animation:"ss-fade 0.2s ease both",marginBottom:"14px"}}>
              <div style={{
                display:"flex",alignItems:"center",gap:"10px",
                background:CARD_ON,border:`1px solid ${LINE_STRONG}`,
                borderRadius:"100px",padding:"10px 16px",
              }}>
                <input
                  type="text"
                  value={freeNote}
                  onChange={e=>setFreeNote(e.target.value)}
                  placeholder="Add context…"
                  aria-label="Add context"
                  style={{
                    background:"transparent",border:"none",outline:"none",
                    color:INK,fontSize:"16px",fontFamily:"'DM Sans',sans-serif",
                    flex:1,minWidth:0,
                  }}
                />
                {freeNote&&(
                  <button onClick={()=>setFreeNote("")} aria-label="Clear" style={{background:"none",border:"none",cursor:"pointer",color:SOFT,fontSize:"18px",padding:"0",lineHeight:1}}>×</button>
                )}
              </div>
              <div style={{fontSize:"12px",color:SOFT,margin:"6px 0 0 16px"}}>Your note stays on this device.</div>
            </div>
          )}
          <div style={{display:"flex",gap:"10px"}}>
            <button onClick={()=>setStep(4)} aria-label="Back" style={{...sBtn,flex:"0 0 72px"}}>←</button>
            <button onClick={()=>setStep(6)} style={{...pBtn(accent),flex:1}}>
              {sources.length>0?`${sources.length} selected · Next →`:"Skip →"}
            </button>
          </div>
        </div>
      )}

      {/* ── Information value ── */}
      {step===6&&(
        <div style={card} key="s6">
          <FormBadge valence={valence} eventfulness={eventfulness}/>
          <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",marginBottom:"16px",gap:"8px"}}>
            <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"26px",fontWeight:500,lineHeight:1.25,margin:0}}>
              Do these sounds carry useful information?
            </h2>
            <InfoBubble text="Some environments contain sounds that carry functional meaning — alarms, signals, voices — not just acoustic background. Consider whether the sounds you hear are purely atmospheric or also communicative."/>
          </div>
          <div style={{height:"1px",background:LINE,marginBottom:"18px"}}/>
          <div style={{display:"flex",flexDirection:"column",gap:"10px",marginBottom:"36px"}}>
            {INFO_OPTIONS.map(opt=>{
              const on=infoValue===opt.value;
              return(
                <div key={opt.value} onClick={()=>setInfoValue(opt.value)} style={{background:on?CARD_ON:CARD,border:on?`2px solid ${accent}`:`1px solid ${LINE_STRONG}`,borderRadius:"12px",padding:on?"15px 17px":"16px 18px",cursor:"pointer",transition:"all 0.2s",display:"flex",alignItems:"center",gap:"14px"}}>
                  <div style={{width:"12px",height:"12px",borderRadius:"50%",flexShrink:0,boxSizing:"border-box",transition:"background 0.2s",background:on?accent:"transparent",border:on?"none":`2px solid ${LINE_STRONG}`}}/>
                  <div>
                    <div style={{fontSize:"16px",fontWeight:500,marginBottom:"2px"}}>{opt.label}</div>
                    <div style={{fontSize:"13px",color:SOFT}}>{opt.sub}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{display:"flex",gap:"10px"}}>
            <button onClick={()=>setStep(5)} aria-label="Back" style={{...sBtn,flex:"0 0 72px"}}>←</button>
            <button onClick={()=>{if(infoValue!==null)setStep(7);}} style={{...pBtn(accent,infoValue!==null?1:0.4),flex:1}}>Done →</button>
          </div>
        </div>
      )}

      {/* ── Done ── (entry is saved automatically on arrival)
          Closing animation: the still form appears, one soft ring travels outward,
          then DONE settles in, then the caption. */}
      {step===7&&(
        <div className="done-anim" style={{width:"100%",maxWidth:"380px",textAlign:"center"}} key="s7">
          <h2 style={{fontFamily:"'Cormorant Garamond',serif",fontSize:"56px",fontWeight:500,letterSpacing:"0.14em",lineHeight:1,margin:"0 0 4px",paddingLeft:"0.14em",animation:"done-track 2s cubic-bezier(.2,.7,.2,1) 1.6s both"}}>DONE</h2>
          <div style={{position:"relative",display:"flex",justifyContent:"center",animation:"done-form .9s ease both"}}>
            <SoundForm valence={valence} eventfulness={eventfulness} size={250} frozen/>
            <div className="done-ring" style={{position:"absolute",left:"50%",top:"50%",width:250,height:250,margin:"-125px 0 0 -125px",borderRadius:"50%",border:`1px solid ${accent}`,boxShadow:`0 0 14px 1px ${accent}, inset 0 0 14px 1px ${accent}`,animation:"done-ring 3s cubic-bezier(.2,.6,.3,1) .2s both",pointerEvents:"none"}}/>
          </div>
          <div style={{fontSize:"13px",color:SOFT,letterSpacing:"0.04em",marginTop:"-4px",marginBottom:"40px",animation:"done-fade .9s ease 3.2s both"}}>
            {saved?"Saved entry":"Could not save this entry on this device"}
          </div>
          <button onClick={reset} style={{...sBtn,padding:"12px 22px",animation:"done-fade .9s ease 3.55s both"}}>New assessment</button>
        </div>
      )}
    </div>
  );
}
