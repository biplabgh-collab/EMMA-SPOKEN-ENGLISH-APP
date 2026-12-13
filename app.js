
/* ================= ADMIN & ACCESS CODE VERIFICATION ENGINE ================= */
var CFG = window.EMMA_CONFIG || {};
var ADMIN_DEFAULT_PASS = CFG.ADMIN_PASS || "BG2026";
var SIGN_SALT = CFG.SIGN_SALT || "EMMA_BG_2026_SECURE_KEY";

function calcCodeChecksum(prefix, daysTag, numPart){
  var raw = SIGN_SALT + ":" + prefix + ":" + daysTag + ":" + numPart;
  var h = 5381;
  for(var i = 0; i < raw.length; i++){
    h = ((h << 5) + h) + raw.charCodeAt(i);
    h = h & 0x7fffffff;
  }
  return String(h % 9000 + 1000); // 4-digit signature
}

function generateSignedCode(daysVal){
  var tag = (daysVal === "LT") ? "LT" : (daysVal + "D");
  var rand4 = String(Math.floor(1000 + Math.random() * 9000));
  var sig = calcCodeChecksum("EMMA", tag, rand4);
  return "EMMA-" + tag + "-" + rand4 + sig;
}

function verifyStudentCode(inputCode){
  var c = String(inputCode || "").trim().toUpperCase();
  if(!c) return { ok: false, msg: "❌ অনুগ্রহ করে অ্যাক্সেস কোড দিন।" };

  // Check if revoked locally by admin
  var revoked = gj("emma_revoked_codes");
  if(revoked[c]) return { ok: false, msg: "🚫 এই কোডটি অ্যাডমিন দ্বারা বন্ধ (Blocked) করা হয়েছে।" };

  // Master demo/emergency student code if enabled
  if(CFG.DEMO_CODE_ENABLED !== false && (c === "2026" || c === "EMMA-2026" || c === CFG.DEMO_CODE)){
    return { ok: true, label: "Standard Student Access" };
  }

  // Validate signed admin-generated codes: EMMA-<TAG>-<4RAND><4SIG>
  var parts = c.split("-");
  if(parts.length === 3 && parts[0] === "EMMA" && parts[2].length === 8){
    var tag = parts[1];
    var rand4 = parts[2].slice(0, 4);
    var sig = parts[2].slice(4, 8);
    if(calcCodeChecksum("EMMA", tag, rand4) === sig){
      // Check expiry on first activation
      var actMap = gj("emma_code_activations");
      var now = Date.now();
      if(!actMap[c]){
        actMap[c] = now;
        sj("emma_code_activations", actMap);
      }
      if(tag !== "LT"){
        var days = parseInt(tag.replace("D",""), 10) || 30;
        var expTime = actMap[c] + days * 86400000;
        if(now > expTime){
          return { ok: false, msg: "⌛ এই অ্যাক্সেস কোডের মেয়াদ (" + days + " দিন) শেষ হয়ে গেছে। নতুন কোডের জন্য অ্যাডমিনের সাথে যোগাযোগ করুন।" };
        }
      }
      return { ok: true, label: (tag === "LT" ? "Lifetime Access" : tag.replace("D"," দিন") + " Access") };
    }
  }
  return { ok: false, msg: "❌ ভুল অ্যাক্সেস কোড! সঠিক কোড পেতে অ্যাডমিনের সাথে যোগাযোগ করুন।" };
}

/* ================= CORE STATE & STORAGE ================= */
var ACC = "en-GB", A = document.getElementById("app"), NAV = document.getElementById("nav");
var done = {}, tdone = {}, gdone = {}, mscore = {}, XP = 0;
var L = 1, S = 0, ok = false, rec = null, TAB = "ai";
var CHAT = [], CUR_TOPIC = "Daily Conversation", CUR_LESSON_CTX = "", AUTO_MODE = true, CALL_ACTIVE = false, TOPIC_TURN = 0;
var MOCK_STATE = null;
var EMMA_STATE = "idle"; // "idle" | "speaking" | "listening"

/* Clean 3-State Media Config (NO fake mouth blink, NO dancing still photo!) */
var DEF_MEDIA={idlePhoto:"assets/madam.jpg",talkVideo:"assets/speaking.mp4",listenVideo:"assets/listening.mp4"};
var MEDIA=Object.assign({},DEF_MEDIA);

function gj(k){ try{ return JSON.parse(localStorage.getItem(k) || "{}"); }catch(e){ return {}; } }
function sj(k,v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }
function esc(s){
  return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

function loadMedia(){
  var m = gj("emma_clean_media_v4");
  if(m){
    if(m.idlePhoto) MEDIA.idlePhoto = m.idlePhoto;
    if(m.talkVideo) MEDIA.talkVideo = m.talkVideo;
    if(m.listenVideo) MEDIA.listenVideo = m.listenVideo;
  }
}
function saveMedia(){
  try{
    localStorage.setItem("emma_clean_media_v4", JSON.stringify({
      idlePhoto: MEDIA.idlePhoto && MEDIA.idlePhoto.indexOf("blob:") === 0 ? "" : MEDIA.idlePhoto,
      talkVideo: MEDIA.talkVideo && MEDIA.talkVideo.indexOf("blob:") === 0 ? "" : MEDIA.talkVideo,
      listenVideo: MEDIA.listenVideo && MEDIA.listenVideo.indexOf("blob:") === 0 ? "" : MEDIA.listenVideo
    }));
  }catch(e){
    alert("ছবিটি একটু বড় সাইজের, অনুগ্রহ করে ছোট ফাইল দিন।");
  }
}

/* ===== SYNCED VIDEO STAGE: idle photo is the base, speaking/listening videos fade over it ===== */
var LIP=0,LIPT=null,BC=0,SAYTOK=0,SILENT=0;
function lyr(id,on){
  var e=document.getElementById(id); if(!e) return;
  e.classList.toggle("on",!!on);
  if(e.tagName==="VIDEO"){
    if(on){ var p=e.play(); if(p&&p.catch) p.catch(function(){}); }
    else setTimeout(function(){ if(!e.classList.contains("on")){ try{e.pause();}catch(x){} } },420);
  }
}
function lipStart(){
  clearInterval(LIPT); LIP=Date.now();
  LIPT=setInterval(function(){
    var v=document.getElementById("stageTalkVid");
    if(!v||EMMA_STATE!=="speaking"||BC<2) return;   /* no word events on this voice -> keep lips moving */
    if(Date.now()-LIP>800){ if(!v.paused) v.pause(); }
    else if(v.paused){ var p=v.play(); if(p&&p.catch) p.catch(function(){}); }
  },150);
}
function lipStop(){ clearInterval(LIPT); LIPT=null; }
function applyStageMedia(state){
  if(state==="idle" && CALL_ACTIVE) state="listening";
  EMMA_STATE=state||"idle";
  var st=document.getElementById("vstage"),dot=document.getElementById("ldot"),lt=document.getElementById("ltxt");
  if(st){ st.classList.remove("speaking","listening"); if(EMMA_STATE!=="idle") st.classList.add(EMMA_STATE); }
  if(dot) dot.className="dot"+(EMMA_STATE==="speaking"?" spk":(EMMA_STATE==="listening"?" lst":""));
  if(lt) lt.textContent=EMMA_STATE==="speaking"?"Miss Emma Speaking…":(EMMA_STATE==="listening"?"🎙️ Miss Emma Listening…":"LIVE CLASS · Miss Emma");
  var sp=EMMA_STATE==="speaking"&&!!MEDIA.talkVideo, ls=EMMA_STATE==="listening"&&!!MEDIA.listenVideo;
  lyr("stageIdleImg",!!MEDIA.idlePhoto);
  lyr("stageDefaultCard",!MEDIA.idlePhoto);
  lyr("stageTalkVid",sp); lyr("stageListenVid",ls);
}
function renderVideoStage(enSub,bnSub){
  var ip=MEDIA.idlePhoto?" on":"";
  return "<div class='vstage' id='vstage'>"+
   "<div class='vtop'><span class='livepill'><span class='dot' id='ldot'></span><span id='ltxt'>LIVE CLASS · Miss Emma</span></span><div class='eq'><b></b><b></b><b></b><b></b></div></div>"+
   "<div class='media-box'>"+
    "<div id='stageDefaultCard' class='default-madam layer"+(MEDIA.idlePhoto?"":" on")+"'><div class='madam-badge-icon'>👩‍🏫</div><div style='font-weight:700;font-size:15.5px;color:#fff'>Miss Emma · Spoken English Teacher</div><button class='btn sm' style='pointer-events:auto' onclick='openMediaSetup()'>📷 Photo &amp; 2 Videos সেট করুন</button></div>"+
    "<img id='stageIdleImg' class='steady-img layer"+ip+"' src='"+esc(MEDIA.idlePhoto)+"' alt='Miss Emma'>"+
    "<video id='stageListenVid' class='steady-vid layer' playsinline muted loop preload='auto' src='"+esc(MEDIA.listenVideo)+"' data-src='"+esc(MEDIA.listenVideo)+"'></video>"+
    "<video id='stageTalkVid' class='steady-vid layer' playsinline muted loop preload='auto' src='"+esc(MEDIA.talkVideo)+"' data-src='"+esc(MEDIA.talkVideo)+"'></video>"+
   "</div>"+
   "<div class='vsub'><div class='vsub-en' id='vsubEn'>"+esc(enSub||"Hello! Welcome to class. Let's speak English together!")+"</div>"+
   "<div class='vsub-bn' id='vsubBn'>🇮🇳 "+esc(bnSub||"নমস্কার! ক্লাসে স্বাগতম। চলুন একসাথে ইংরেজিতে কথা বলি!")+"</div></div></div>";
}

/* ================= NATURAL FEMALE VOICE ENGINE ================= */
if(window.speechSynthesis){ speechSynthesis.onvoiceschanged = function(){ speechSynthesis.getVoices(); }; }

function pickBestVoice(){
  var rx = ACC=="en-US" ? /en[-_]US/i : (ACC=="en-IN" ? /en[-_]IN/i : /en[-_]GB/i);
  var all = speechSynthesis.getVoices();
  var v = all.filter(function(x){ return rx.test(x.lang); });
  if(!v.length) v = all.filter(function(x){ return /^en/i.test(x.lang); });
  var pref = v.filter(function(x){
    return /female|hazel|serena|libby|sonia|kate|samantha|zira|jenny|aria|neerja|heera|veena|google uk english female|google us english/i.test(x.name);
  });
  return pref[0] || v[0] || null;
}

function say(t, r, onDone, bnText){
  try{
    speechSynthesis.cancel(); lipStop();
    var tok=++SAYTOK;
    var clean=String(t||"").replace(/[*#_`]/g,"").trim();
    if(!clean){ if(onDone) onDone(); return; }
    var se=document.getElementById("vsubEn"),sbEl=document.getElementById("vsubBn");
    if(se) se.textContent=clean;
    if(sbEl&&bnText) sbEl.textContent="🇮🇳 "+bnText;
    var parts=clean.match(/[^.!?]+[.!?]*\s*/g)||[clean],chunks=[],cur="";
    parts.forEach(function(p){ if(cur&&(cur+p).length>170){chunks.push(cur);cur=p;}else cur+=p; });
    if(cur) chunks.push(cur);
    var i=0,fin=function(){ if(tok!==SAYTOK) return; lipStop(); applyStageMedia("idle"); if(onDone) onDone(); };
    var next=function(){
      if(tok!==SAYTOK) return;
      if(i>=chunks.length){ fin(); return; }
      var u=new SpeechSynthesisUtterance(chunks[i++].trim());
      u.lang=ACC; u.rate=r||0.92; u.pitch=1.06;
      var v=pickBestVoice(); if(v) u.voice=v;
      u.onboundary=function(){ LIP=Date.now(); BC++; };
      u.onstart=function(){ LIP=Date.now(); };
      u.onend=next;
      u.onerror=function(e){ if(tok!==SAYTOK||(e&&(e.error==="interrupted"||e.error==="canceled"))) return; next(); };
      speechSynthesis.speak(u);
    };
    BC=0; applyStageMedia("speaking"); lipStart(); next();
  }catch(e){ applyStageMedia("idle"); if(onDone) onDone(); }
}

function sb(t){
  try{
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(t);
    u.lang = "bn-IN"; u.rate = 0.95;
    var v = speechSynthesis.getVoices().filter(function(x){ return /^bn/i.test(x.lang); })[0];
    if(v) u.voice = v;
    speechSynthesis.speak(u);
  }catch(e){}
}

/* ================= STUDENT LOGIN & ADMIN PANEL ================= */
function login(msg){
  NAV.style.display = "none";
  CALL_ACTIVE = false;
  try{ speechSynthesis.cancel(); if(rec) rec.stop(); }catch(e){}
  A.innerHTML =
    "<div style='text-align:center;margin-top:30px'>"+
      "<div style='font-size:58px'>👩‍🏫</div>"+
      "<h1>Miss Emma AI</h1>"+
      "<small>Personal Spoken English Classroom</small>"+
    "</div>"+
    "<div class='card' style='margin-top:16px'>"+
      "<div style='text-align:center;font-weight:700;margin-bottom:8px'>🔐 Student Access Code দিন</div>"+
      "<input id='pw' type='text' placeholder='যেমন: EMMA-30D-...' onkeydown='if(event.key===\"Enter\")submitL()' style='text-align:center;font-size:18px;font-weight:700;letter-spacing:2px;text-transform:uppercase'>"+
      (msg ? "<div class='fb bad'>"+esc(msg)+"</div>" : "")+
      "<button class='btn' style='width:100%;margin-top:10px;padding:12px' onclick='submitL()'>🚀 ক্লাসে প্রবেশ করুন</button>"+
    "</div>"+
    "<div style='text-align:center;margin-top:14px'>"+
      "<button class='b2' onclick='adminLoginPrompt()'>🛡️ Admin Panel</button>"+
    "</div>";
}

function submitL(){
  var code = (document.getElementById("pw").value || "").trim();
  var res = verifyStudentCode(code);
  if(res.ok){
    sj("emma_active_session", { code: code.toUpperCase(), label: res.label, at: Date.now() });
    enterApp();
  }else{
    login(res.msg);
  }
}

function enterApp(){
  done = gj("emma_prog_v4");
  tdone = gj("emma_tp_v4");
  gdone = gj("emma_gr_v4");
  XP = Number(localStorage.getItem("emma_xp_v4") || 0);
  loadMedia();
  NAV.style.display = "flex";
  goTab("ai");
}

function out(){
  localStorage.removeItem("emma_active_session");
  CALL_ACTIVE = false;
  login();
}

function save(){
  sj("emma_prog_v4", done);
  sj("emma_tp_v4", tdone);
  sj("emma_gr_v4", gdone);
  localStorage.setItem("emma_xp_v4", String(XP));
}
function addXP(n){ XP += n; save(); }

/* Admin Panel Authentication & Dashboard */
function adminLoginPrompt(err){
  NAV.style.display = "none";
  A.innerHTML =
    "<div class='top'><button class='b2' onclick='login()'>← Student Login</button><h1>🛡️ Admin Login</h1></div>"+
    "<div class='card' style='margin-top:16px'>"+
      "<div style='font-weight:700;margin-bottom:6px'>Admin Master Password দিন</div>"+
      "<input id='apw' type='password' placeholder='Admin Password' onkeydown='if(event.key===\"Enter\")checkAdmin()'>"+
      (err ? "<div class='fb bad'>"+esc(err)+"</div>" : "")+
      "<button class='btn teal' style='width:100%;margin-top:10px' onclick='checkAdmin()'>🔓 Admin Panel খুলুন</button>"+
      "<p class='mu' style='font-size:12px;margin-top:8px'>ডিফল্ট Admin Password: <b>BG2026</b> (ভেতরে গিয়ে পরিবর্তন করতে পারবেন)</p>"+
    "</div>";
}

function checkAdmin(){
  var p = (document.getElementById("apw").value || "").trim();
  var savedAdminPass = localStorage.getItem("emma_admin_pass") || ADMIN_DEFAULT_PASS;
  if(p === savedAdminPass){
    renderAdminPanel();
  }else{
    adminLoginPrompt("❌ Admin Password সঠিক নয়!");
  }
}

function renderAdminPanel(notice){
  NAV.style.display = "none";
  var codes = gj("emma_admin_codes");
  var revoked = gj("emma_revoked_codes");
  var listKeys = Object.keys(codes).reverse();

  var h = "<div class='top'><button class='b2' onclick='login()'>← Exit Admin</button><h1>🛡️ Admin Panel</h1><div class='sp'></div><button class='btn sm' onclick='enterApp()'>App খুলুন →</button></div>";
  if(notice) h += "<div class='fb ok'>"+esc(notice)+"</div>";

  /* 1. Generate Student Access Code */
  h += "<div class='card' style='border-color:var(--pri2)'>"+
    "<h2>🎟️ নতুন Student Access Code তৈরি করুন</h2>"+
    "<p class='mu' style='font-size:12.5px;margin:2px 0 8px'>এখান থেকে তৈরি করা কোড যেকোনো স্টুডেন্টের ফোনে দিলে তবেই অ্যাপ খুলবে।</p>"+
    "<input id='stName' placeholder='স্টুডেন্টের নাম (যেমন: Rina Das)' style='margin-bottom:6px'>"+
    "<select id='stDays' style='width:100%;padding:10px;margin-bottom:8px'>"+
      "<option value='30'>৩০ দিনের মেয়াদ (30 Days)</option>"+
      "<option value='90'>৯০ দিনের মেয়াদ (3 Months)</option>"+
      "<option value='180'>১৮০ দিনের মেয়াদ (6 Months)</option>"+
      "<option value='365'>১ বছরের মেয়াদ (365 Days)</option>"+
      "<option value='LT'>আজীবন মেয়াদ (Lifetime)</option>"+
    "</select>"+
    "<button class='btn' style='width:100%' onclick='adminCreateCode()'>✨ Generate Student Code</button>"+
  "</div>";

  /* 2. List of Generated Codes */
  h += "<div class='card'><b>📋 তৈরি করা Access Code তালিকা ("+listKeys.length+")</b>";
  if(!listKeys.length){
    h += "<p class='mu' style='font-size:13px'>এখনো কোনো কোড তৈরি করা হয়নি।</p>";
  }else{
    listKeys.forEach(function(k){
      var item = codes[k];
      var isRev = !!revoked[k];
      var waText = encodeURIComponent("নমস্কার "+item.name+", আপনার Miss Emma Spoken English App-এর Access Code হলো: "+k+" ("+item.plan+")। অ্যাপটি খুলে এই কোডটি দিন।");
      h += "<div style='padding:9px 0;border-bottom:1px solid var(--line)'>"+
        "<div style='display:flex;align-items:center;justify-content:space-between'>"+
          "<div><b style='font-size:15px;color:var(--pri2)'>"+esc(k)+"</b><br><small>"+esc(item.name)+" · "+esc(item.plan)+"</small></div>"+
          "<span class='badge' style='"+(isRev?"background:var(--bb);color:var(--bad)":"")+"'>"+(isRev?"Blocked":"Active")+"</span>"+
        "</div>"+
        "<div class='row' style='margin:6px 0 0'>"+
          "<button class='btn g sm' onclick='copyCodeText(\""+esc(k)+"\")'>📋 Copy</button>"+
          "<a class='btn teal sm' style='text-decoration:none' target='_blank' href='https://wa.me/?text="+waText+"'>📲 WhatsApp</a>"+
          "<button class='btn g sm' onclick='toggleRevokeCode(\""+esc(k)+"\")'>"+(isRev?"✅ Unblock":"🚫 Block")+"</button>"+
        "</div>"+
      "</div>";
    });
  }
  h += "</div>";

  /* 3. Change Admin Password */
  h += "<div class='card'><b>🔑 Admin Password পরিবর্তন করুন</b>"+
    "<div class='row' style='margin-top:6px'>"+
      "<input id='newAdminPw' placeholder='নতুন Admin Password লিখুন'>"+
      "<button class='btn g sm' onclick='updateAdminPass()'>Save</button>"+
    "</div>"+
  "</div>";

  A.innerHTML = h;
}

function adminCreateCode(){
  var name = (document.getElementById("stName").value || "").trim() || "Student";
  var days = document.getElementById("stDays").value;
  var code = generateSignedCode(days);
  var codes = gj("emma_admin_codes");
  codes[code] = {
    name: name,
    plan: (days === "LT" ? "Lifetime" : days + " Days"),
    created: new Date().toLocaleDateString()
  };
  sj("emma_admin_codes", codes);
  renderAdminPanel("✅ নতুন কোড তৈরি হয়েছে: " + code);
}

function copyCodeText(c){
  if(navigator.clipboard) navigator.clipboard.writeText(c);
  alert("কোড কপি হয়েছে: " + c);
}

function toggleRevokeCode(c){
  var rev = gj("emma_revoked_codes");
  if(rev[c]) delete rev[c];
  else rev[c] = true;
  sj("emma_revoked_codes", rev);
  renderAdminPanel("কোড স্ট্যাটাস আপডেট হয়েছে: " + c);
}

function updateAdminPass(){
  var np = (document.getElementById("newAdminPw").value || "").trim();
  if(np.length < 4){ alert("কমপক্ষে ৪ অক্ষরের পাসওয়ার্ড দিন।"); return; }
  localStorage.setItem("emma_admin_pass", np);
  renderAdminPanel("✅ Admin Password পরিবর্তন হয়েছে!");
}

/* ================= CLEAN 3-MEDIA SETUP MODAL ================= */
function cleanDriveUrl(raw){
  var u = (raw||"").trim();
  if(!u) return "";
  var gd = u.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || u.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if(gd) return "https://drive.google.com/uc?export=download&id=" + gd[1];
  return u;
}

function openMediaSetup(){
  var m = document.createElement("div");
  m.className = "modal"; m.id = "mmodal";
  m.innerHTML = "<div class='mbox'>"+
    "<h2>📷 Madam HD Photo &amp; 2 Videos Setup</h2>"+
    "<p style='font-size:13px;line-height:1.5;margin:4px 0 10px'><b>কীভাবে কাজ করবে:</b><br>• কথা না বললে <b>১ নম্বর স্থির HD ছবি</b> দেখাবে (কোনো নড়াচড়া বা ব্লিঙ্ক হবে না)।<br>• কথা বলার সময় <b>২ নম্বর Speaking Video</b> চলবে।<br>• আপনার কথা শোনার সময় <b>৩ নম্বর Listening Video</b> চলবে।</p>"+

    "<div class='card' style='padding:10px'>"+
      "<b>১. Idle HD Picture (স্থির ছবি — কথা না বললে দেখাবে)</b>"+
      "<input type='file' accept='image/*' onchange='uploadIdlePhoto(this)' style='margin:5px 0'>"+
      "<input id='mIdleUrl' value='"+esc(MEDIA.idlePhoto.indexOf("data:")===0?"":MEDIA.idlePhoto)+"' placeholder='অথবা ছবির লিংক (URL) দিন'>"+
    "</div>"+

    "<div class='card' style='padding:10px'>"+
      "<b>২. Speaking Video (কথা বলার MP4 ভিডিও)</b>"+
      "<input type='file' accept='video/mp4,video/*' onchange='uploadLocalVid(this,true)' style='margin:5px 0'>"+
      "<input id='mTalkUrl' value='"+esc(MEDIA.talkVideo.indexOf("blob:")===0?"":MEDIA.talkVideo)+"' placeholder='Talking MP4 বা Google Drive লিংক দিন'>"+
    "</div>"+

    "<div class='card' style='padding:10px'>"+
      "<b>৩. Listening Video (হাসিমুখে শোনার MP4 ভিডিও)</b>"+
      "<input type='file' accept='video/mp4,video/*' onchange='uploadLocalVid(this,false)' style='margin:5px 0'>"+
      "<input id='mListenUrl' value='"+esc(MEDIA.listenVideo.indexOf("blob:")===0?"":MEDIA.listenVideo)+"' placeholder='Listening MP4 বা Google Drive লিংক দিন'>"+
    "</div>"+

    "<div class='row' style='margin-top:10px'>"+
      "<button class='btn g sm' onclick='clearAllMedia()'>🗑️ সব রিসেট করুন</button>"+
      "<div class='sp'></div>"+
      "<button class='btn teal' onclick='saveMediaUrls()'>✅ Save &amp; Apply</button>"+
      "<button class='btn g' onclick='closeMediaModal()'>বন্ধ</button>"+
    "</div>"+
  "</div>";
  document.body.appendChild(m);
}
function closeMediaModal(){ var m=document.getElementById("mmodal"); if(m) m.remove(); }

function uploadIdlePhoto(inp){
  var f = inp.files && inp.files[0]; if(!f) return;
  var reader = new FileReader();
  reader.onload = function(ev){
    var img = new Image();
    img.onload = function(){
      var c = document.createElement("canvas");
      var maxW = 720, scale = Math.min(1, maxW / img.width);
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      MEDIA.idlePhoto = c.toDataURL("image/jpeg", 0.86);
      saveMedia();
      closeMediaModal();
      goTab(TAB);
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(f);
}

function uploadLocalVid(inp, isTalk){
  var f = inp.files && inp.files[0]; if(!f) return;
  var url = URL.createObjectURL(f);
  if(isTalk) MEDIA.talkVideo = url;
  else MEDIA.listenVideo = url;
  closeMediaModal();
  goTab(TAB);
}

function saveMediaUrls(){
  var iu = cleanDriveUrl(document.getElementById("mIdleUrl").value);
  var tu = cleanDriveUrl(document.getElementById("mTalkUrl").value);
  var lu = cleanDriveUrl(document.getElementById("mListenUrl").value);
  if(iu) MEDIA.idlePhoto = iu;
  if(tu) MEDIA.talkVideo = tu;
  if(lu) MEDIA.listenVideo = lu;
  saveMedia();
  closeMediaModal();
  goTab(TAB);
}

function clearAllMedia(){
  MEDIA = Object.assign({}, DEF_MEDIA);
  localStorage.removeItem("emma_clean_media_v4");
  closeMediaModal();
  goTab(TAB);
}

/* ================= MULTI-PROVIDER AI KEY ENGINE (GEMINI AQ/AIza + GROQ + OPENROUTER) ================= */
var GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"];

function callSingleGeminiAttempt(apiKey, modelName, promptText, useHeaderOnly){
  var baseUrl = "https://generativelanguage.googleapis.com/v1beta/models/" + modelName + ":generateContent";
  var url = useHeaderOnly ? baseUrl : (baseUrl + "?key=" + encodeURIComponent(apiKey));
  var headers = { "Content-Type": "application/json" };
  if(useHeaderOnly){
    headers["x-goog-api-key"] = apiKey;
  }
  return fetch(url, {
    method: "POST",
    headers: headers,
    body: JSON.stringify({ contents: [{ parts: [{ text: promptText }] }] })
  }).then(function(r){ return r.json(); });
}

function callGroqOrOpenRouter(apiKey, promptText){
  var isGroq = /^gsk_/i.test(apiKey);
  var endpoint = isGroq
    ? "https://api.groq.com/openai/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  var model = isGroq ? "llama-3.3-70b-versatile" : "google/gemini-2.0-flash-exp:free";
  return fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + apiKey
    },
    body: JSON.stringify({
      model: model,
      messages: [{ role: "user", content: promptText }],
      temperature: 0.7
    })
  }).then(function(r){ return r.json(); }).then(function(d){
    var txt = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    if(txt){
      return { candidates: [{ content: { parts: [{ text: txt }] } }], _provider: isGroq ? "Groq AI" : "OpenRouter AI" };
    }
    return { error: { message: (d && d.error && d.error.message) || "Invalid Groq/OpenRouter key." } };
  });
}

function tryModelsSequential(apiKey, promptText, idx){
  // Support Groq (gsk_...) or OpenRouter (sk-or-...) keys seamlessly
  if(/^gsk_|^sk-or-/i.test(apiKey)){
    return callGroqOrOpenRouter(apiKey, promptText);
  }

  var list = GEMINI_MODELS;
  var savedModel = localStorage.getItem("emma_gemini_model");
  if(idx === 0 && savedModel && list.indexOf(savedModel) > 0){
    list = [savedModel].concat(list.filter(function(m){ return m !== savedModel; }));
  }
  if(idx >= list.length){
    return Promise.resolve({ error: { message: "No free Gemini model responded for this key." } });
  }
  var curModel = list[idx];
  var isAQ = /^AQ\./i.test(apiKey);

  // For AQ. keys: send ONLY x-goog-api-key header first (never both ?key= and header together!)
  return callSingleGeminiAttempt(apiKey, curModel, promptText, isAQ).then(function(data){
    if(data && data.candidates){
      localStorage.setItem("emma_gemini_model", curModel);
      return data;
    }
    var errMsg = (data && data.error && data.error.message) || "";
    // Retry opposite auth transport once on same model before moving on
    return callSingleGeminiAttempt(apiKey, curModel, promptText, !isAQ).then(function(data2){
      if(data2 && data2.candidates){
        localStorage.setItem("emma_gemini_model", curModel);
        return data2;
      }
      var errMsg2 = (data2 && data2.error && data2.error.message) || errMsg;
      if(/ACCESS_TOKEN_TYPE_UNSUPPORTED|API_KEY_SERVICE_BLOCKED|API key not valid/i.test(errMsg2)){
        return data2;
      }
      return tryModelsSequential(apiKey, promptText, idx + 1);
    });
  });
}

function openKeyModal(){
  var cur = localStorage.getItem("emma_gemini_key") || "";
  var m = document.createElement("div");
  m.className = "modal"; m.id = "kmodal";
  m.innerHTML = "<div class='mbox'><h2>🔑 আপনার মোবাইলের নিজস্ব AI API Key</h2>"+
    "<div class='tip'><b>১) Google Gemini Key (AIzaSy... / AQ...):</b><br>• <b>aistudio.google.com/apikey</b> থেকে Key তৈরি করে ডানদিকের <b>Copy আইকনে</b> ট্যাপ করে কপি করুন (লেখা চেপে কপি করলে শেষে <code>...</code> থেকে যায়)।<br><br><b>২) বিকল্প ১০০% ফ্রি Groq Key (gsk_...):</b><br>• যদি Google-এর <code>AQ.</code> Key আপনার অ্যাকাউন্টে কাজ না করে, তবে <b>console.groq.com/keys</b> থেকে ১ মিনিটে ফ্রি <code>gsk_...</code> Key বানিয়ে এখানে দিলেও Miss Emma সুপার-ফাস্ট চলবে!</div>"+
    "<input id='gkey' type='text' value='"+esc(cur)+"' placeholder='AIzaSy... বা AQ.Ab8... বা gsk_... পেস্ট করুন'>"+
    "<div id='kstatus' style='margin-top:8px;font-size:13px;line-height:1.45'></div>"+
    "<div class='row' style='margin-top:10px'>"+
      "<button class='btn teal' onclick='testAndSaveKey()'>✅ Save &amp; Test Key</button>"+
      "<button class='btn g' onclick='closeKeyModal()'>বন্ধ</button>"+
    "</div></div>";
  document.body.appendChild(m);
}
function closeKeyModal(){ var m=document.getElementById("kmodal"); if(m) m.remove(); }
function testAndSaveKey(){
  var k = (document.getElementById("gkey").value || "").trim().replace(/^["']|["']$/g, "");
  var st = document.getElementById("kstatus");
  if(!k){
    localStorage.removeItem("emma_gemini_key");
    localStorage.removeItem("emma_gemini_model");
    closeKeyModal(); goTab(TAB); return;
  }
  if(/\.\.\.$/.test(k) || k.length < 25){
    st.innerHTML = "<div class='fb bad'>⚠️ <b>অসম্পূর্ণ Key কপি হয়েছে!</b> আপনি সম্ভবত <code>...</code> সহ ছোট লেখাটি কপি করেছেন। AI Studio-তে Key-এর ডান পাশে থাকা <b>Copy আইকনে (📋)</b> ট্যাপ করে পুরো ৫৩ অক্ষরের Key কপি করুন।</div>";
    return;
  }
  st.innerHTML = "⏳ API Key যাচাই করা হচ্ছে…";
  tryModelsSequential(k, "Reply with just one word: OK", 0).then(function(d){
    if(d && d.candidates){
      localStorage.setItem("emma_gemini_key", k);
      var md = d._provider || localStorage.getItem("emma_gemini_model") || "Gemini AI";
      st.innerHTML = "<div class='fb ok'>🎉 দারুণ! আপনার API Key সঠিকভাবে যুক্ত হয়েছে ("+esc(md)+")।</div>";
      setTimeout(function(){ closeKeyModal(); goTab(TAB); }, 850);
    }else{
      var reason = (d && d.error && d.error.message) ? d.error.message : "Unknown error";
      if(/ACCESS_TOKEN_TYPE_UNSUPPORTED|API_KEY_SERVICE_BLOCKED|invalid authentication credentials/i.test(reason)){
        st.innerHTML = "<div class='fb bad'>⚠️ Google আপনার অ্যাকাউন্টের নতুন <code>AQ.</code> Key-টিকে সরাসরি ব্রাউজার REST কল থেকে ব্লক করেছে।<br><br><b>২টি সহজ সমাধান:</b><br>১) <b>console.cloud.google.com/apis/credentials</b> খুলে <b>+ CREATE CREDENTIALS → API key</b> থেকে ক্লাসিক <code>AIzaSy...</code> Key নিন।<br>২) অথবা <b>console.groq.com/keys</b> থেকে সম্পূর্ণ ফ্রি <code>gsk_...</code> Key বানিয়ে এখানে পেস্ট করুন—সাথে সাথে চালু হয়ে যাবে!</div>";
      }else{
        st.innerHTML = "<div class='fb bad'>❌ সংযোগ হয়নি: "+esc(reason)+"</div>";
      }
    }
  }).catch(function(){
    localStorage.setItem("emma_gemini_key", k);
    closeKeyModal(); goTab(TAB);
  });
}

/* ================= NAVIGATION & UNIVERSAL HEADER (API KEY IN EVERY TAB) ================= */
function goTab(t){
  TAB = t;
  try{ speechSynthesis.cancel(); applyStageMedia("idle"); }catch(e){}
  document.querySelectorAll(".nb").forEach(function(b){ b.classList.remove("act"); });
  var el = document.getElementById("nb-"+t); if(el) el.classList.add("act");
  A.scrollTop = 0;
  if(t=="ai") aiHome();
  else if(t=="map") map();
  else if(t=="gram") gramList();
  else if(t=="iv") ivList();
  else if(t=="more") moreHome();
}

function headerBar(title, sub, backFn){
  var hasKey = !!localStorage.getItem("emma_gemini_key");
  var accLbl = ACC=="en-GB" ? "🇬🇧 UK" : (ACC=="en-IN" ? "🇮🇳 IN" : "🇺🇸 US");
  return "<div class='top'>"+
    (backFn ? "<button class='b2' onclick='"+backFn+"'>←</button>" : "")+
    "<div><h1>"+title+"</h1>"+(sub ? "<small>"+sub+" · ⭐ "+XP+" XP</small>" : "")+"</div>"+
    "<div class='sp'></div>"+
    "<button class='b2' onclick='cycleAcc()'>"+accLbl+"</button>"+
    "<button class='b2' style='"+(hasKey?"border-color:#16a34a;color:var(--ok)":"border-color:#f59e0b;color:var(--warn)")+"' onclick='openKeyModal()'>"+(hasKey?"🟢 My API":"🔑 Set API")+"</button>"+
    "<button class='b2' onclick='out()'>🔒</button>"+
  "</div>"+
  (!hasKey ? "<div class='api-strip' onclick='openKeyModal()'>🔑 আপনার মোবাইলের ফ্রি <b>Gemini API Key</b> সেট করতে এখানে ট্যাপ করুন →</div>" : "");
}

function cycleAcc(){
  ACC = (ACC=="en-GB") ? "en-IN" : (ACC=="en-IN" ? "en-US" : "en-GB");
  goTab(TAB);
}

/* ================= 1. LIVE MADAM (ENCOURAGING TWO-WAY CONVERSATION) ================= */
var AUTO_TOPICS = [
  ["Morning Routine","সকালের রুটিন","Good morning! Don't hesitate—tell me, what time do you usually wake up, and what is your favourite part of the morning?","সুপ্রভাত! একদম সংকোচ করবেন না—বলুন তো, আপনি সাধারণত কয়টায় ঘুম থেকে ওঠেন এবং সকালের কোন সময়টা আপনার সবচেয়ে ভালো লাগে?"],
  ["My Family & Home","আমার পরিবার","You are doing great! Tell me a little about your family. Who inspires you the most at home?","আপনি দারুণ করছেন! আপনার পরিবার সম্পর্কে একটু বলুন। বাড়িতে কে আপনাকে সবচেয়ে বেশি অনুপ্রাণিত করেন?"],
  ["Bengali Food & Sweets","বাঙালি খাবার ও মিষ্টি","Let's talk about food! What is your favourite Bengali dish or sweet, and why do you love it?","চলুন খাবার নিয়ে কথা বলি! আপনার প্রিয় বাঙালি খাবার বা মিষ্টি কী এবং কেন সেটি এত ভালো লাগে?"],
  ["Train Journey","ট্রেন ভ্রমণ","Have you travelled by local or express train recently? Tell me one interesting thing you saw on your journey!","আপনি কি সম্প্রতি লোকাল বা এক্সপ্রেস ট্রেনে যাতায়াত করেছেন? যাত্রাপথে দেখা মজার কোনো অভিজ্ঞতা বলুন!"],
  ["Learning English","ইংরেজি শেখা","I am very proud of your effort! Why do you want to speak fluent English, and how will it help your future?","আপনার চেষ্টার জন্য আমি সত্যিই গর্বিত! আপনি কেন অনর্গল ইংরেজি বলতে চান এবং এটি আপনার ভবিষ্যতে কীভাবে সাহায্য করবে?"],
  ["Village vs City","গ্রাম বনাম শহর","What do you like more—peaceful village greenery or busy city life? Share your honest opinion in two sentences!","আপনার কোনটি বেশি ভালো লাগে—শান্ত গ্রামের সবুজ প্রকৃতি নাকি ব্যস্ত শহরের জীবন? দুটি বাক্যে আপনার মতামত বলুন!"],
  ["Mobile & AI","মোবাইল ও প্রযুক্তি","How do you use your smartphone to learn new skills every day? Give me one example!","আপনি প্রতিদিন নতুন দক্ষতা শিখতে কীভাবে স্মার্টফোন ব্যবহার করেন? একটি উদাহরণ দিন!"],
  ["Dream Career","স্বপ্নের পেশা","Imagine five years from today—what is your dream job or business? Speak with confidence!","আজ থেকে পাঁচ বছর পরের কথা ভাবুন—আপনার স্বপ্নের চাকরি বা ব্যবসা কী? আত্মবিশ্বাসের সাথে বলুন!"]
];
var XT="Cricket|ক্রিকেট;Rainy Day|বর্ষার দিন;Durga Puja|দুর্গাপুজো;Kolkata Street Food|কলকাতার স্ট্রিট ফুড;Poila Boishakh|পয়লা বৈশাখ;My Best Friend|আমার best friend;School Days|স্কুলের দিন;College Life|কলেজ জীবন;My Hobby|আমার শখ;Movies and Songs|সিনেমা ও গান;Festivals|উৎসব;Travel Dreams|ভ্রমণের স্বপ্ন;Health and Yoga|স্বাস্থ্য ও যোগব্যায়াম;Money and Saving|টাকা ও সঞ্চয়;Online Shopping|অনলাইন শপিং;Social Media|সোশ্যাল মিডিয়া;Job Interview|ইন্টারভিউ;Office Life|অফিসের জীবন;Phone Call|ফোনে কথা;Doctor Visit|ডাক্তারের কাছে;Weather|আবহাওয়া;Winter Mornings|শীতের সকাল;River and Boat|নদী ও নৌকা;Books and Reading|বই পড়া;Gardening|বাগান করা;Cooking at Home|বাড়িতে রান্না;Bus and Metro|বাস ও মেট্রো;Wedding|বিয়েবাড়ি;My Teacher|আমার শিক্ষক;Technology|প্রযুক্তি;Environment|পরিবেশ;Helping Others|অন্যকে সাহায্য;Sports Day|খেলার দিন;Shopping Mall|শপিং মল;Hospital|হাসপাতাল;Banking|ব্যাংকের কাজ;Hotel Booking|হোটেল বুকিং;Airport|এয়ারপোর্ট;Making New Friends|নতুন বন্ধু;Future Plans|ভবিষ্যৎ পরিকল্পনা".split(";");
AUTO_TOPICS=AUTO_TOPICS.concat(XT.map(function(x){var p=x.split("|");return [p[0],p[1],"Let us talk about "+p[0].toLowerCase()+"! What is the first thing that comes to your mind, and why?","চলুন ‘"+p[1]+"’ নিয়ে কথা বলি! প্রথমেই আপনার মনে কী আসে, আর কেন?"];}));

function aiHome(){
  if(!CHAT.length){
    var first = AUTO_TOPICS[0];
    CUR_TOPIC = first[0];
    CHAT.push({
      role: "ai",
      text: first[2],
      bn: first[3],
      hint: "I usually wake up at 6 AM, and I love drinking tea in the morning."
    });
  }
  var lastAi = CHAT.slice().reverse().find(function(x){ return x.role == "ai"; }) || CHAT[0];

  var h = headerBar("🎥 Miss Emma Live", CALL_ACTIVE ? "🔴 Live Voice Call" : "Topic: " + CUR_TOPIC);
  h += renderVideoStage(lastAi.text, lastAi.bn);

  /* Live Voice Call & Media Buttons */
  h += "<div class='row' style='margin:6px 0 10px'>"+
    (CALL_ACTIVE
      ? "<button class='btn red' style='flex:1' onclick='stopVoiceCall()'>📵 End Live Call</button>"
      : "<button class='btn teal' style='flex:1' onclick='startVoiceCall()'>🎙️ Start Live Voice Call</button>")+
    "<button class='btn g' onclick='openMediaSetup()'>📷 Photo &amp; 2 Videos</button>"+
  "</div>";

  /* Topic Controls */
  h += "<div class='card' style='padding:10px'>"+
    "<div class='row' style='margin:0'>"+
      "<button class='btn sm' onclick='nextAutoTopic()'>🔄 নতুন Topic</button>"+
      "<button class='btn g sm' onclick='startMockInterview()'>🎯 Mock Interview</button>"+
      "<button class='btn g sm' onclick='clearChat()'>🗑️ Clear</button>"+
      "<div class='sp'></div>"+
      "<span class='badge'>Encouraging AI</span>"+
    "</div>"+
    "<div class='row' style='margin:8px 0 0'>"+
      "<input id='ctopic' placeholder='যেকোনো টপিক লিখুন (যেমন: Cricket, Rainy Day, Job)…'>"+
      "<button class='btn g sm' onclick='setCustomTopic()'>শুরু</button>"+
    "</div>"+
  "</div>";

  /* Chat History */
  h += "<div class='chatbox' id='cbox'>";
  CHAT.forEach(function(m, idx){
    if(m.role == "ai"){
      h += "<div class='msg ai'><b>👩‍🏫 Miss Emma:</b><br>"+esc(m.text)+
        (m.bn ? "<div class='mu' style='font-size:12.5px;margin-top:4px'>🇮🇳 "+esc(m.bn)+"</div>" : "")+
        (m.hint ? "<div style='font-size:12px;color:var(--pri);margin-top:4px'>💡 <b>চেষ্টা করুন:</b> <i>\""+esc(m.hint)+"\"</i></div>" : "")+
        "<div class='row' style='margin:6px 0 0'>"+
          "<button class='btn g sm' onclick='say(CHAT["+idx+"].text,0.92,null,CHAT["+idx+"].bn)'>🔊 শুনুন</button>"+
          "<button class='btn g sm' onclick='say(CHAT["+idx+"].text,0.68,null,CHAT["+idx+"].bn)'>🐢 ধীরে</button>"+
        "</div></div>";
    }else{
      h += "<div class='msg me'>"+esc(m.text)+"</div>";
      if(m.fb){
        h += "<div class='corr"+(m.ok?" good":"")+"'>"+m.fb+
          (m.fixed ? "<div class='row' style='margin:6px 0 0'><button class='btn sm' onclick='say(\""+esc(m.fixed)+"\")'>🔊 সঠিক বাক্য শুনুন</button></div>" : "")+
        "</div>";
      }
    }
  });
  h += "<div id='aiTyping'></div></div>";

  /* Input Bar */
  h += "<div class='card' style='position:sticky;bottom:6px;padding:9px'>"+
    "<div class='row' style='margin:0'>"+
      "<input id='ain' placeholder='ইংরেজিতে বলুন বা লিখুন…' onkeydown='if(event.key===\"Enter\")sendAI()'>"+
      "<button class='btn' id='amic'>🎤</button>"+
      "<button class='btn teal' onclick='sendAI()'>Send</button>"+
    "</div>"+
  "</div>";

  A.innerHTML = h;
  applyStageMedia(EMMA_STATE);
  A.scrollTop = A.scrollHeight;
  document.getElementById("amic").onclick = function(){ startSingleMic("ain", function(){ sendAI(); }); };
}

function clearChat(){
  CALL_ACTIVE = false; MOCK_STATE = null; CHAT = []; CUR_LESSON_CTX = "";
  try{ speechSynthesis.cancel(); if(rec) rec.stop(); applyStageMedia("idle"); }catch(e){}
  aiHome();
}

function setCustomTopic(){
  var v = (document.getElementById("ctopic").value || "").trim();
  if(!v) return;
  startTopicAI(v, "Custom topic chosen by student: " + v);
}

function startTopicAI(topic, contextStr){
  NAV.style.display = "flex";
  document.querySelectorAll(".nb").forEach(function(b){ b.classList.remove("act"); });
  document.getElementById("nb-ai").classList.add("act");
  TAB = "ai"; CUR_TOPIC = topic; CUR_LESSON_CTX = contextStr || topic; MOCK_STATE = null; TOPIC_TURN = 0; CHAT = [];
  var en = "Wonderful choice! Let us talk about " + topic + ". Don't worry about mistakes—just tell me one or two sentences about " + topic.toLowerCase() + "!";
  var bn = "দারুণ পছন্দ! চলুন ‘" + topic + "’ নিয়ে কথা বলি। ভুল হওয়ার ভয় একদম করবেন না—এই বিষয়ে ১-২টি ইংরেজি বাক্য বলুন!";
  var hint = "I think " + topic.toLowerCase() + " is very interesting because...";
  CHAT.push({ role: "ai", text: en, bn: bn, hint: hint });
  aiHome();
  speakAndAutoListen(en, bn);
}

function nextAutoTopic(){
  var choices = AUTO_TOPICS.filter(function(x){ return x[0] !== CUR_TOPIC; });
  var pick = choices[Math.floor(Math.random() * choices.length)];
  CUR_TOPIC = pick[0]; CUR_LESSON_CTX = ""; MOCK_STATE = null; TOPIC_TURN = 0;
  CHAT.push({ role: "ai", text: pick[2], bn: pick[3], hint: "" });
  aiHome();
  speakAndAutoListen(pick[2], pick[3]);
}

/* Two-Way Live Voice Call */
function startVoiceCall(){
  var R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!R){
    alert("এই ব্রাউজারে অটো-মাইক সাপোর্ট নেই। লেখার ঘরে ট্যাপ করে মোবাইলের কিবোর্ডের Mic দিয়ে বলুন বা Chrome-এ HTTPS লিংকে খুলুন।");
    return;
  }
  CALL_ACTIVE = true;
  var lastAi = CHAT.slice().reverse().find(function(x){ return x.role == "ai"; });
  aiHome();
  if(lastAi) speakAndAutoListen(lastAi.text, lastAi.bn);
}

function stopVoiceCall(){
  CALL_ACTIVE = false;
  try{ speechSynthesis.cancel(); if(rec) rec.stop(); }catch(e){}
  applyStageMedia("idle");
  aiHome();
}

function speakAndAutoListen(text, bnText){
  say(text, 0.92, function(){
    if(CALL_ACTIVE && TAB == "ai"){
      setTimeout(function(){ beginContinuousListen(); }, 300);
    }
  }, bnText);
}

function beginContinuousListen(){
  if(!CALL_ACTIVE || TAB != "ai") return;
  var R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!R) return;
  try{ if(rec) rec.stop(); }catch(e){}
  try{
    rec = new R();
    rec.lang = ACC;
    rec.interimResults = true;
    rec.continuous = false;
    applyStageMedia("listening");
    var micBtn = document.getElementById("amic");
    if(micBtn) micBtn.classList.add("rec");

    var finalStr = "";
    rec.onresult = function(ev){
      var interim = "";
      for(var i = ev.resultIndex; i < ev.results.length; i++){
        if(ev.results[i].isFinal) finalStr += ev.results[i][0].transcript;
        else interim += ev.results[i][0].transcript;
      }
      var box = document.getElementById("ain");
      if(box) box.value = finalStr || interim;
    };
    rec.onend = function(){
      rec = null;
      applyStageMedia("idle");
      var mb = document.getElementById("amic");
      if(mb) mb.classList.remove("rec");
      var box = document.getElementById("ain");
      var spoken = (finalStr || (box ? box.value : "")).trim();
      if(spoken && CALL_ACTIVE){
        SILENT=0; sendAI();
      }else if(CALL_ACTIVE){
        SILENT++;
        if(SILENT%3===0){
          var nd="Take your time! Tell me just one small sentence about "+CUR_TOPIC.toLowerCase()+". I am listening.";
          speakAndAutoListen(nd,"ধীরে ধীরে বলুন! এই বিষয়ে শুধু একটি ছোট বাক্য বলুন। আমি শুনছি।");
        }else setTimeout(function(){ if(CALL_ACTIVE) beginContinuousListen(); }, 650);
      }
    };
    rec.onerror = function(err){
      rec = null;
      applyStageMedia("idle");
      if(err && (err.error == "not-allowed" || err.error == "service-not-allowed")){
        CALL_ACTIVE = false;
        aiHome();
        alert("মাইক্রোফোন পারমিশন ব্লক আছে। Chrome-এ HTTPS লিংকে খুলে Microphone Allow দিন অথবা কিবোর্ডের Mic ব্যবহার করুন।");
      }
    };
    rec.start();
  }catch(e){ rec = null; applyStageMedia("idle"); }
}

/* Encouraging Sentence Analyzer */
function analyzeSentence(raw){
  var t = raw.trim(), issues = [], fixed = t;
  fixed = fixed.replace(/(^|\s)i(\s|'|$)/g, "$1I$2");
  fixed = fixed.charAt(0).toUpperCase() + fixed.slice(1);
  if(!/[.!?]$/.test(fixed)) fixed += ".";

  var rules = [
    [/\bi am agree\b/i, function(s){ return s.replace(/\bi am agree\b/i,"I agree"); }, "‘agree’ নিজেই verb, তাই ‘am’ বসবে না (I agree হবে)।"],
    [/\bi is\b/i, function(s){ return s.replace(/\bi is\b/i,"I am"); }, "‘I’-এর সাথে সবসময় ‘am’ বসে।"],
    [/\b(he|she|it) are\b/i, function(s){ return s.replace(/\b(he|she|it) are\b/i,"$1 is"); }, "He/She/It-এর সাথে ‘is’ বসে।"],
    [/\b(you|we|they) is\b/i, function(s){ return s.replace(/\b(you|we|they) is\b/i,"$1 are"); }, "You/We/They-এর সাথে ‘are’ বসে।"],
    [/\b(he|she) don't\b/i, function(s){ return s.replace(/\b(he|she) don't\b/i,"$1 doesn't"); }, "He/She-এর সাথে ‘doesn't’ বসে।"],
    [/\b(he|she) (go|come|like|work|live|eat|play|want)\b/i, function(s){ return s.replace(/\b(he|she) (go|come|like|work|live|eat|play|want)\b/i, function(_,p,v){ return p+" "+(v=="go"?"goes":v+"s"); }); }, "He/She-এর সাথে verb-এ s/es যোগ হয়।"],
    [/\byesterday i (go|come|eat|see|buy)\b/i, function(s){ return s.replace(/\byesterday i (go|come|eat|see|buy)\b/i, function(_,v){ var m={go:"went",come:"came",eat:"ate",see:"saw",buy:"bought"}; return "Yesterday I "+m[v.toLowerCase()]; }); }, "গতকালের ঘটনায় verb-এর Past form বসে।"],
    [/\bdid not (went|came|ate|saw|bought|had)\b/i, function(s){ return s.replace(/\bdid not (went|came|ate|saw|bought|had)\b/i, function(_,v){ var m={went:"go",came:"come",ate:"eat",saw:"see",bought:"buy",had:"have"}; return "did not "+m[v.toLowerCase()]; }); }, "‘did not’-এর পরে verb-এর মূল রূপ বসে।"],
    [/\bdiscuss about\b/i, function(s){ return s.replace(/\bdiscuss about\b/i,"discuss"); }, "‘discuss’-এর পরে ‘about’ লাগে না।"],
    [/\bi am (go|come|eat|read|work|learn|study)\b/i, function(s){ return s.replace(/\bi am (go|come|eat|read|work|learn|study)\b/i, function(_,v){ return "I am "+(v=="come"?"coming":v+"ing"); }); }, "‘am’-এর পরে verb-এর সাথে -ing যোগ হয়।"]
  ];
  rules.forEach(function(r){
    if(r[0].test(fixed)){ fixed = r[1](fixed); issues.push(r[2]); }
  });
  var words = t.split(/\s+/).filter(Boolean);
  if(words.length < 3 && issues.length == 0){
    issues.push("খুব ভালো চেষ্টা! আরেকটু বড় করে পুরো বাক্যে বললে আরও সুন্দর শোনাবে।");
    fixed = "I think " + t.toLowerCase().replace(/[.!?]+$/,"") + ".";
  }
  return { issues: issues, fixed: fixed };
}

function sendAI(){
  var inpEl = document.getElementById("ain");
  if(!inpEl) return;
  var txt = inpEl.value.trim();
  if(!txt) return;
  inpEl.value = "";

  if(MOCK_STATE){ handleMockReply(txt); return; }

  var res = analyzeSentence(txt);
  var fbHtml = res.issues.length
    ? "👏 <b>দারুণ চেষ্টা করেছেন!</b> সামান্য ঠিক করে বলুন:<br>❌ <b>আপনার বাক্য:</b> "+esc(txt)+"<br>✅ <b>সঠিক ইংরেজি:</b> <b>"+esc(res.fixed)+"</b><br>💡 <b>ব্যাখ্যা:</b> "+res.issues.join(" ")
    : "🌟 <b>শাবাশ! (+10 XP)</b> আপনার ইংরেজি বাক্যটি একদম নিখুঁত হয়েছে: <b>"+esc(res.fixed)+"</b>";

  addXP(res.issues.length ? 5 : 10);
  CHAT.push({ role: "me", text: txt, ok: res.issues.length == 0, fb: fbHtml, fixed: res.fixed });
  TOPIC_TURN++;
  aiHome();

  var key = localStorage.getItem("emma_gemini_key");
  if(key){
    var typ = document.getElementById("aiTyping");
    if(typ) typ.innerHTML = "<div class='mu' style='font-size:12.5px;padding:4px'>👩‍🏫 Miss Emma আপনার উত্তর শুনছেন…</div>";
    callGeminiLive(key, txt);
    return;
  }

  /* Built-in Warm & Motivating Teacher Response */
  var en = "", bn = "", hint = "";
  if(AUTO_MODE && TOPIC_TURN >= 2){
    TOPIC_TURN = 0;
    var choices = AUTO_TOPICS.filter(function(x){ return x[0] !== CUR_TOPIC; });
    var nxt = choices[Math.floor(Math.random() * choices.length)];
    CUR_TOPIC = nxt[0];
    en = (res.issues.length ? "Good try! You can say: " + res.fixed + " " : "You are speaking so well! ") +
         "Let us move to an exciting new topic: " + nxt[0] + ". " + nxt[2];
    bn = "নতুন টপিক (" + nxt[1] + "): " + nxt[3];
  }else{
    var encouragements = [
      ["I love your confidence! Can you tell me one more sentence about " + CUR_TOPIC.toLowerCase() + "?", "আপনার আত্মবিশ্বাস দারুণ! এই বিষয়ে আরও একটি বাক্য বলুন।", "It is very useful for me every day."],
      ["You are improving fast! Why do you find " + CUR_TOPIC.toLowerCase() + " interesting?", "আপনি খুব দ্রুত উন্নতি করছেন! এটি আপনার কাছে কেন আকর্ষণীয় মনে হয়?", "I find it interesting because it helps me learn."],
      ["Keep going, you are doing great! How would you explain " + CUR_TOPIC.toLowerCase() + " to your friend?", "চালিয়ে যান, দারুণ বলছেন! বন্ধুকে এটি কীভাবে বোঝাবেন?", "Let me tell you about " + CUR_TOPIC.toLowerCase() + "."]
    ];
    var pick = encouragements[CHAT.length % encouragements.length];
    en = (res.issues.length ? "Nice effort! Better way: " + res.fixed + " " : "Wonderful! ") + pick[0];
    bn = pick[1]; hint = pick[2];
  }

  CHAT.push({ role: "ai", text: en, bn: bn, hint: hint });
  aiHome();
  speakAndAutoListen(en, bn);
}

function callGeminiLive(key, userText){
  applyStageMedia("listening");
  var hist=CHAT.slice(-9,-1).map(function(m){ return (m.role==="ai"?"Emma: ":"Student: ")+m.text; }).join("\n");
  var move="";
  if(TOPIC_TURN>=7){
    var ch=AUTO_TOPICS.filter(function(x){ return x[0]!==CUR_TOPIC; }),nx=ch[Math.floor(Math.random()*ch.length)];
    CUR_TOPIC=nx[0]; TOPIC_TURN=0; CUR_LESSON_CTX="";
    move="Smoothly move to a NEW topic now: "+nx[0]+". Link it naturally to what the student just said.";
  }else if(TOPIC_TURN>0&&TOPIC_TURN%5===0){
    move="This turn, tell a very short fun story (3 simple sentences) about the topic, then ask one easy question about the story.";
  }
  var ctx=CUR_LESSON_CTX?("Lesson context: "+CUR_LESSON_CTX):("Topic: "+CUR_TOPIC);
  var prompt="You are Miss Emma, a warm, patient spoken-English teacher on a live video call with a Bengali-medium student from West Bengal. "+ctx+". Recent conversation:\n"+hist+"\nStudent just said: \""+userText+"\"\n"+
   "Rules: 1) React naturally like a real person and always encourage. 2) Use simple words: 2 short sentences, then ONE easy question. 3) Never end the conversation; keep it going non-stop. 4) If the student's sentence has a grammar, tense, preposition or word mistake, put the corrected sentence in fix and a short simple explanation in Bengali (West Bengal style, grammar words stay in English) in why; otherwise leave fix and why empty. 5) "+move+"\n"+
   "Reply with JSON ONLY: {\"en\":\"your reply\",\"bn\":\"Bengali meaning of en\",\"hint\":\"a short example answer the student can say\",\"fix\":\"\",\"why\":\"\"}";
  tryModelsSequential(key, prompt, 0).then(function(data){
    var raw=data&&data.candidates&&data.candidates[0]&&data.candidates[0].content&&data.candidates[0].content.parts[0].text||"";
    var j=null,en="",bn="",hint="";
    try{ j=JSON.parse(raw.replace(/```json|```/g,"").trim()); en=j.en||""; bn=j.bn||""; hint=j.hint||""; }
    catch(e){ en=raw.replace(/[\u0980-\u09FF]+/g,"").replace(/[*#`]/g,"").trim()||"Wonderful effort! Tell me more."; bn="দারুণ বলছেন! আরও একটু ইংরেজিতে বলুন।"; }
    if(!en) throw new Error("empty");
    var me=null; for(var q=CHAT.length-1;q>=0;q--){ if(CHAT[q].role==="me"){me=CHAT[q];break;} }
    if(me&&j){
      if(j.fix){ me.ok=false; me.fixed=j.fix; me.fb="👏 <b>দারুণ চেষ্টা!</b> একটু ঠিক করে বলুন:<br>❌ <b>আপনার বাক্য:</b> "+esc(me.text)+"<br>✅ <b>সঠিক ইংরেজি:</b> <b>"+esc(j.fix)+"</b>"+(j.why?"<br>📖 "+esc(j.why):""); }
      else { me.ok=true; me.fixed=me.text; me.fb="🌟 <b>শাবাশ!</b> একদম ঠিক বলেছেন।"; }
    }
    SILENT=0;
    CHAT.push({ role:"ai", text:en, bn:bn, hint:hint });
    aiHome(); speakAndAutoListen(en, bn);
  }).catch(function(){
    var fb="You are doing great! Please tell me one more sentence about "+CUR_TOPIC+".";
    CHAT.push({ role:"ai", text:fb, bn:"দারুণ বলছেন! এই বিষয়ে আরও একটি বাক্য বলুন।" });
    aiHome(); speakAndAutoListen(fb,"দারুণ বলছেন! এই বিষয়ে আরও একটি বাক্য বলুন।");
  });
}

/* ================= 2. 30 LEVELS WITH ENRICHED MEANINGFUL STORIES & IN-LESSON LIVE TALK ================= */
var STG=[
  [1,6,"🌱 Starter · A1","#10b981"],
  [7,12,"🌿 Basic · A2","#06b6d4"],
  [13,18,"🚀 Confident · B1","#8b5cf6"],
  [19,24,"🔥 Fluent · B2","#f97316"],
  [25,28,"💼 Professional · C1","#ec4899"],
  [29,30,"👑 Master · C2","#eab308"]
];

var D=[
  {t:"Greetings & First Meeting",s:[
    {x:"Hello! My name is Rina, and I live in Kolkata. Every morning I smile and say 'Good morning' to my neighbours. Being polite helps me make new friends easily.",
     g:"নমস্কার! আমার নাম রিনা, এবং আমি কলকাতায় থাকি। প্রতিদিন সকালে আমি হাসিমুখে প্রতিবেশীদের 'সুপ্রভাত' জানাই। ভদ্র ব্যবহার আমাকে সহজেই নতুন বন্ধু বানাতে সাহায্য করে।",
     q:"How does Rina greet her neighbours every morning?",r:"Good morning",w:"Good night"},
    {x:"When Arjun meets his new English teacher at school, he says, 'Good afternoon, Madam. How are you?' The teacher smiles warmly and replies, 'I am doing very well, thank you for asking.'",
     g:"অর্জুন যখন স্কুলে তার নতুন ইংরেজি শিক্ষিকার সাথে দেখা করে, সে বলে, 'শুভ অপরাহ্ন ম্যাডাম, আপনি কেমন আছেন?' শিক্ষিকা উষ্ণ হাসি দিয়ে উত্তর দেন, 'আমি খুব ভালো আছি, জিজ্ঞাসা করার জন্য ধন্যবাদ।'",
     q:"How does the teacher feel?",r:"Very well",w:"Tired"}
  ]},
  {t:"My Family & Home",s:[
    {x:"I live in a happy joint family in South 24 Parganas. My father works in an office, and my mother teaches at a high school. In the evening, we all sit together and drink tea.",
     g:"আমি দক্ষিণ ২৪ পরগনার একটি সুখী যৌথ পরিবারে থাকি। আমার বাবা অফিসে কাজ করেন, এবং আমার মা একটি উচ্চ বিদ্যালয়ে শিক্ষকতা করেন। সন্ধ্যায় আমরা সবাই একসাথে বসে চা খাই।",
     q:"Where does the mother teach?",r:"At a high school",w:"At a college"},
    {x:"My younger sister Mina is twelve years old and loves painting. She draws colourful flowers and birds in her sketchbook. Our grandparents feel very proud when they see her drawings.",
     g:"আমার ছোট বোন মিনার বয়স বারো বছর এবং সে ছবি আঁকতে খুব ভালোবাসে। সে তার স্কেচবুকে রঙিন ফুল ও পাখি আঁকে। আমাদের দাদু-ঠাকুমা ওর আঁকা দেখে খুব গর্ববোধ করেন।",
     q:"What does Mina love doing?",r:"Painting",w:"Singing"}
  ]},
  {t:"Numbers, Dates & Time",s:[
    {x:"Our morning train to Sealdah leaves sharply at seven thirty. Rahim always reaches the station ten minutes early so he never misses it. Punctuality is a great habit for every student.",
     g:"শিয়ালদহ যাওয়ার আমাদের সকালের ট্রেনটি ঠিক সাতটা তিরিশে ছাড়ে। রহিম সবসময় দশ মিনিট আগে স্টেশনে পৌঁছায় যাতে ট্রেন মিস না হয়। সময়ানুবর্তিতা প্রতিটি ছাত্রের জন্য একটি দারুণ অভ্যাস।",
     q:"When does the train leave?",r:"At seven thirty",w:"At eight o'clock"},
    {x:"Today is the fifteenth of August, our Independence Day. There are twenty-five students in our classroom, and we decorated the hall with fifty small flags.",
     g:"আজ পনেরোই আগস্ট, আমাদের স্বাধীনতা দিবস। আমাদের ক্লাসরুমে পঁচিশজন ছাত্রছাত্রী আছে, এবং আমরা পঞ্চাশটি ছোট পতাকা দিয়ে হলঘর সাজিয়েছি।",
     q:"How many students are in the classroom?",r:"Twenty-five",w:"Fifty"}
  ]},
  {t:"Food & Bengali Flavours",s:[
    {x:"Ananya loves traditional Bengali food like steamed rice, dal, and fried hilsa fish. However, she does not like very spicy fast food. Every Sunday, her grandmother makes sweet payesh for everyone.",
     g:"অনন্যা ভাত, ডাল ও ইলিশ মাছ ভাজার মতো ঐতিহ্যবাহী বাঙালি খাবার খুব ভালোবাসে। তবে সে অতিরিক্ত ঝাল ফাস্ট ফুড পছন্দ করে না। প্রতি রবিবার তার ঠাকুমা সবার জন্য মিষ্টি পায়েস বানান।",
     q:"What does Ananya's grandmother make on Sundays?",r:"Sweet payesh",w:"Spicy noodles"},
    {x:"During lunch break, Kabir goes to a clean local café near his office. He orders two vegetable sandwiches and a cup of hot ginger tea. The total bill comes to eighty rupees.",
     g:"দুপুরের বিরতিতে কবির তার অফিসের কাছের একটি পরিষ্কার ক্যাফেতে যায়। সে দুটি ভেজিটেবল স্যান্ডউইচ এবং এক কাপ গরম আদা চা অর্ডার করে। মোট বিল হয় আশি টাকা।",
     q:"What kind of tea does Kabir order?",r:"Hot ginger tea",w:"Cold coffee"}
  ]},
  {t:"Daily Routine & Habits",s:[
    {x:"Suman wakes up at six o'clock every morning and goes for a brisk walk by the river. After returning home, he practises spoken English for twenty minutes before breakfast. This daily routine keeps him energetic all day.",
     g:"সুমন প্রতিদিন সকাল ছয়টায় ঘুম থেকে ওঠে এবং নদীর ধার দিয়ে দ্রুত হাঁটতে যায়। বাড়ি ফিরে জলখাবারের আগে সে বিশ মিনিট স্পোকেন ইংলিশ প্র্যাকটিস করে। এই দৈনন্দিন রুটিন তাকে সারাদিন চনমনে রাখে।",
     q:"How long does Suman practise spoken English?",r:"Twenty minutes",w:"Two hours"},
    {x:"On Sundays, Priya does not go to her computer class. She helps her mother clean the terrace garden and waters all the plants. In the afternoon, she reads storybooks or listens to Rabindra Sangeet.",
     g:"রবিবার প্রিয়া তার কম্পিউটার ক্লাসে যায় না। সে তার মাকে ছাদের বাগান পরিষ্কার করতে সাহায্য করে এবং সব গাছে জল দেয়। বিকেলে সে গল্পের বই পড়ে অথবা রবীন্দ্রসঙ্গীত শোনে।",
     q:"What does Priya listen to in the afternoon?",r:"Rabindra Sangeet",w:"Rock music"}
  ]},
  {t:"Home, Village & Places",s:[
    {x:"There is a peaceful park near our house with tall green trees and a clean walking track. Every evening, elderly people walk there while children play football happily. The local library is just opposite the park.",
     g:"আমাদের বাড়ির কাছে লম্বা সবুজ গাছ ও পরিষ্কার হাঁটার পথসহ একটি শান্ত পার্ক আছে। প্রতিদিন সন্ধ্যায় বয়স্করা সেখানে হাঁটেন আর বাচ্চারা আনন্দে ফুটবল খেলে। স্থানীয় লাইব্রেরিটি ঠিক পার্কের উল্টো দিকে।",
     q:"Where is the local library located?",r:"Opposite the park",w:"Next to the station"},
    {x:"Our village market becomes very lively on Tuesday and Saturday mornings. Farmers bring fresh vegetables, fruits, and river fish to sell. There is also a post office and a bank branch near the main junction.",
     g:"মঙ্গল ও শনিবার সকালে আমাদের গ্রামের বাজার খুব জমজমাট হয়ে ওঠে। কৃষকরা টাটকা শাকসবজি, ফল এবং নদীর মাছ বিক্রি করতে আনেন। প্রধান মোড়ের কাছে একটি ডাকঘর ও ব্যাংকের শাখাও আছে।",
     q:"When does the village market become lively?",r:"Tuesday and Saturday mornings",w:"Sunday nights"}
  ]},
  {t:"Shopping & Bargaining",s:[
    {x:"Nila goes to the fruit market to buy fresh mangoes and apples. The shopkeeper asks for two hundred rupees per kilo, so Nila politely bargains for a fair price. Finally, she buys two kilos and pays via UPI.",
     g:"নীলা টাটকা আম ও আপেল কিনতে ফলের বাজারে যায়। দোকানদার প্রতি কেজি দুইশো টাকা চান, তাই নীলা ভদ্রভাবে ন্যায্য দামের জন্য দরদাম করে। শেষে সে দুই কেজি কেনে এবং ইউপিআই-এর মাধ্যমে টাকা দেয়।",
     q:"How does Nila pay for the fruits?",r:"Via UPI",w:"By cheque"},
    {x:"Rohit bought a blue cotton shirt online, but it was slightly tight around the shoulders. He contacted customer support and requested a larger size. The delivery executive exchanged the shirt the very next day.",
     g:"রোহিত অনলাইনে একটি নীল সুতির শার্ট কিনেছিল, কিন্তু কাঁধের কাছে সেটি একটু টাইট হচ্ছিল। সে কাস্টমার সাপোর্টে যোগাযোগ করে একটি বড় সাইজ চায়। পরের দিনই ডেলিভারি কর্মী শার্টটি বদলে দিয়ে যান।",
     q:"Why did Rohit exchange the shirt?",r:"It was too tight",w:"Wrong colour"}
  ]},
  {t:"Happening Right Now",s:[
    {x:"Look outside the window—it is raining heavily right now! Mother is making hot pakoras in the kitchen, and Father is reading the evening newspaper. The cool breeze feels wonderful after a warm day.",
     g:"জানালার বাইরে তাকান—এখন মুষলধারে বৃষ্টি পড়ছে! মা রান্নাঘরে গরম পকোড়া ভাজছেন, এবং বাবা সন্ধ্যার খবরের কাগজ পড়ছেন। গরম দিনের পর এই ঠান্ডা বাতাস দারুণ লাগছে।",
     q:"What is Mother doing right now?",r:"Making hot pakoras",w:"Watching television"},
    {x:"Right now, dozens of commuters are waiting on platform number two for the evening local train. A student is revising English notes on his phone while listening to soft music through earphones.",
     g:"এই মুহূর্তে বহু যাত্রী সন্ধ্যার লোকাল ট্রেনের জন্য দুই নম্বর প্ল্যাটফর্মে অপেক্ষা করছেন। একজন ছাত্র ইয়ারফোনে হালকা গান শুনতে শুনতে তার ফোনে ইংরেজি নোট ঝালিয়ে নিচ্ছে।",
     q:"Which platform are the commuters waiting on?",r:"Platform number two",w:"Platform number five"}
  ]},
  {t:"Yesterday & Past Memories",s:[
    {x:"Yesterday I visited my grandmother's house in the village after six months. We cooked traditional dishes together and talked about my childhood days. Before returning home, she gave me a jar of homemade mango pickle.",
     g:"গতকাল ছয় মাস পর আমি গ্রামে আমার ঠাকুমার বাড়িতে গিয়েছিলাম। আমরা একসাথে ঐতিহ্যবাহী রান্না করলাম এবং আমার ছোটবেলার দিনগুলোর কথা বললাম। বাড়ি ফেরার আগে তিনি আমাকে ঘরে তৈরি আমের আচারের একটি বয়াম দিলেন।",
     q:"What did grandmother give before returning home?",r:"Homemade mango pickle",w:"A storybook"},
    {x:"Last week, Ali accidentally left his bag on a crowded bus. He immediately called the bus depot and described the bag clearly. Two hours later, the honest conductor returned it safely with everything inside.",
     g:"গত সপ্তাহে আলি ভুলবশত একটি ভিড় বাসে তার ব্যাগ ফেলে এসেছিল। সে সাথে সাথে বাস ডিপোতে ফোন করে ব্যাগটির স্পষ্ট বিবরণ দেয়। দুই ঘণ্টা পর সৎ কন্ডাক্টর ভেতরের সব জিনিসসহ ব্যাগটি নিরাপদে ফিরিয়ে দেন।",
     q:"Who returned Ali's bag safely?",r:"The bus conductor",w:"A taxi driver"}
  ]},
  {t:"Directions & Travel",s:[
    {x:"Excuse me, could you tell me the way to the nearest metro station? Walk straight for two hundred metres, then turn left at the big clock tower. You will see the metro entrance right next to the pharmacy.",
     g:"মাফ করবেন, সবচেয়ে কাছের মেট্রো স্টেশনে যাওয়ার রাস্তাটা একটু বলবেন? দুইশো মিটার সোজা হেঁটে বড় ঘড়ি ঘরের কাছে বাঁ দিকে ঘুরুন। ওষুধের দোকানের ঠিক পাশেই মেট্রো স্টেশনের প্রবেশপথ দেখতে পাবেন।",
     q:"Where should you turn left?",r:"At the big clock tower",w:"At the hospital"},
    {x:"Our express train to New Jalpaiguri departs at eight forty-five from platform six. We checked our coach number on the digital board and found our window seats easily.",
     g:"নিউ জলপাইগুড়ি যাওয়ার আমাদের এক্সপ্রেস ট্রেনটি আটটা পঁয়তাল্লিশে ছয় নম্বর প্ল্যাটফর্ম থেকে ছাড়ে। আমরা ডিজিটাল বোর্ডে আমাদের কোচ নম্বর দেখে সহজেই জানালার পাশের সিট খুঁজে পেলাম।",
     q:"From which platform does the train depart?",r:"Platform six",w:"Platform two"}
  ]},
  {t:"Health & Wellbeing",s:[
    {x:"Sumi woke up with a mild fever and a sore throat yesterday. She visited the family doctor, who advised her to drink warm water, take proper rest, and avoid cold drinks. Today she is feeling much better.",
     g:"গতকাল সুমি হালকা জ্বর ও গলা ব্যথা নিয়ে ঘুম থেকে উঠেছিল। সে পারিবারিক ডাক্তারের কাছে গেলে তিনি গরম জল খেতে, ঠিকমতো বিশ্রাম নিতে এবং ঠান্ডা পানীয় এড়িয়ে চলতে বলেন। আজ সে অনেকটা সুস্থ বোধ করছে।",
     q:"What did the doctor advise Sumi to avoid?",r:"Cold drinks",w:"Warm water"},
    {x:"To stay healthy and stress-free, everyone should sleep at least seven hours every night. Morning yoga and a balanced diet with green vegetables keep both our body and mind strong.",
     g:"সুস্থ ও চাপমুক্ত থাকতে প্রত্যেকের প্রতি রাতে অন্তত সাত ঘণ্টা ঘুমানো উচিত। সকালের যোগব্যায়াম এবং সবুজ শাকসবজিযুক্ত সুষম খাবার আমাদের শরীর ও মন উভয়কেই শক্তিশালী রাখে।",
     q:"How many hours should everyone sleep at night?",r:"At least seven hours",w:"Four hours"}
  ]},
  {t:"Future Plans & Goals",s:[
    {x:"Next month, our family is going to visit Darjeeling during the autumn holidays. We will stay in a cosy hillside hotel, ride the heritage toy train, and watch the sunrise over Kanchenjunga.",
     g:"আগামী মাসে শরতের ছুটিতে আমাদের পরিবার দার্জিলিং ঘুরতে যাচ্ছে। আমরা পাহাড়ের ঢালে একটি সুন্দর হোটেলে থাকব, ঐতিহ্যবাহী টয় ট্রেনে চড়ব এবং কাঞ্চনজঙ্ঘার ওপর সূর্যোদয় দেখব।",
     q:"What will they watch over Kanchenjunga?",r:"The sunrise",w:"A cricket match"},
    {x:"I have decided that I am going to start my own online consultancy this year. First, I will build a professional website, and then I will connect with small businesses that need digital support.",
     g:"আমি ঠিক করেছি যে এ বছর আমি নিজের অনলাইন কনসালটেন্সি শুরু করতে যাচ্ছি। প্রথমে আমি একটি পেশাদার ওয়েবসাইট বানাব, এবং তারপর যেসব ছোট ব্যবসার ডিজিটাল সাহায্য প্রয়োজন তাদের সাথে যুক্ত হব।",
     q:"What will the speaker build first?",r:"A professional website",w:"A shopping mall"}
  ]},
  {t:"Life Experiences",s:[
    {x:"I have visited Delhi and Jaipur twice, and I have always admired their historic architecture. However, I have never travelled to South India yet, so I hope to visit Kerala next winter.",
     g:"আমি দুবার দিল্লি ও জয়পুর গিয়েছি এবং সেখানকার ঐতিহাসিক স্থাপত্যের সবসময় প্রশংসা করেছি। তবে আমি এখনো দক্ষিণ ভারতে যাইনি, তাই আগামী শীতে কেরালা যাওয়ার আশা রাখি।",
     q:"Which place has the speaker not visited yet?",r:"South India",w:"Delhi"},
    {x:"Rafi has just passed his final computer exam with flying colours. He has practised coding and Excel every evening for the last four months, and now he feels proud and confident.",
     g:"রাফি এইমাত্র দারুণ ফলাফলের সাথে তার ফাইনাল কম্পিউটার পরীক্ষায় পাশ করেছে। সে গত চার মাস ধরে প্রতিদিন সন্ধ্যায় কোডিং ও এক্সেল প্র্যাকটিস করেছে, এবং এখন সে গর্বিত ও আত্মবিশ্বাসী বোধ করছে।",
     q:"How does Rafi feel after passing his exam?",r:"Proud and confident",w:"Nervous and sad"}
  ]},
  {t:"School & Office Life",s:[
    {x:"While the senior manager was explaining the new workflow, an urgent client call came in. Everyone stayed calm, took notes carefully, and finished the monthly report before the deadline.",
     g:"সিনিয়র ম্যানেজার যখন নতুন কাজের পদ্ধতি বোঝাচ্ছিলেন, তখন একটি জরুরি ক্লায়েন্ট কল এল। সবাই শান্ত থাকল, মনোযোগ দিয়ে নোট নিল এবং সময়সীমার আগেই মাসিক রিপোর্ট শেষ করল।",
     q:"When did the team finish the monthly report?",r:"Before the deadline",w:"Two days late"},
    {x:"When Mim arrived at the office at nine thirty, her colleagues were already preparing for the morning briefing. Good teamwork makes even a busy workday smooth and enjoyable.",
     g:"মিম যখন সকাল সাড়ে নয়টায় অফিসে পৌঁছাল, তার সহকর্মীরা ইতিমধ্যেই সকালের ব্রিফিংয়ের প্রস্তুতি নিচ্ছিল। ভালো দলগত কাজ ব্যস্ত কর্মদিবসকেও সহজ ও আনন্দদায়ক করে তোলে।",
     q:"What were Mim's colleagues preparing for?",r:"The morning briefing",w:"A birthday party"}
  ]},
  {t:"Expressing Opinions",s:[
    {x:"In my opinion, reading physical books is much better than scrolling on a phone before sleep. Books improve our imagination and vocabulary, whereas bright screens often disturb our rest.",
     g:"আমার মতে, ঘুমানোর আগে ফোনে স্ক্রল করার চেয়ে ছাপা বই পড়া অনেক ভালো। বই আমাদের কল্পনাশক্তি ও শব্দভাণ্ডার বাড়ায়, যেখানে উজ্জ্বল স্ক্রিন প্রায়ই আমাদের বিশ্রামে ব্যাঘাত ঘটায়।",
     q:"What does the speaker think is better before sleep?",r:"Reading physical books",w:"Scrolling on a phone"},
    {x:"Hasan believes that riding a bicycle for short distances is smarter than driving a car. It saves money on fuel, keeps the body fit, and reduces air pollution in our towns.",
     g:"হাসান বিশ্বাস করে যে অল্প দূরত্বের জন্য গাড়ি চালানোর চেয়ে সাইকেল চালানো বেশি বুদ্ধিমানের কাজ। এটি জ্বালানির খরচ বাঁচায়, শরীর সুস্থ রাখে এবং আমাদের শহরের বায়ুদূষণ কমায়।",
     q:"Why does Hasan prefer cycling for short distances?",r:"It saves money and reduces pollution",w:"It is faster than an aeroplane"}
  ]},
  {t:"Polite Calls & Emails",s:[
    {x:"'Good morning, could I speak to Mrs Sen, please?' asked the caller politely. The receptionist replied, 'I am afraid she is in a client meeting right now. Would you like me to take a message?'",
     g:"'সুপ্রভাত, আমি কি মিসেস সেনের সাথে কথা বলতে পারি?' কলার ভদ্রভাবে জিজ্ঞাসা করলেন। রিসেপশনিস্ট উত্তর দিলেন, 'দুঃখিত, উনি এখন একটি ক্লায়েন্ট মিটিংয়ে আছেন। আমি কি কোনো বার্তা রেখে দেব?'",
     q:"Where is Mrs Sen right now?",r:"In a client meeting",w:"Out for lunch"},
    {x:"When writing a formal email, always start with a clear subject line and a polite greeting. Ending with 'I would be grateful for your reply by Friday' sounds much more professional than 'Reply fast.'",
     g:"আনুষ্ঠানিক ইমেল লেখার সময় সবসময় একটি স্পষ্ট সাবজেক্ট লাইন এবং ভদ্র সম্ভাষণ দিয়ে শুরু করুন। 'Reply fast'-এর চেয়ে 'শুক্রবারের মধ্যে উত্তর পেলে কৃতজ্ঞ থাকব' লেখা অনেক বেশি পেশাদার শোনায়।",
     q:"How should you start a formal email?",r:"With a clear subject line and polite greeting",w:"With slang words"}
  ]},
  {t:"Comparisons",s:[
    {x:"Kolkata is much larger and busier than Shantiniketan, offering endless job opportunities. However, Shantiniketan is quieter, greener, and more peaceful for weekend relaxation.",
     g:"কলকাতা শান্তিনিকেতনের চেয়ে অনেক বড় এবং ব্যস্ত, যেখানে অসংখ্য কাজের সুযোগ রয়েছে। তবে সপ্তাহান্তে বিশ্রামের জন্য শান্তিনিকেতন বেশি শান্ত, সবুজ এবং নিরিবিলি।",
     q:"Which place is quieter and greener?",r:"Shantiniketan",w:"Kolkata"},
    {x:"Among the three laptops in the showroom, the silver model is the lightest, while the black model has the longest battery life. Choosing the right device depends on your daily travel needs.",
     g:"শোরুমের তিনটি ল্যাপটপের মধ্যে রুপালি মডেলটি সবচেয়ে হালকা, আর কালো মডেলটির ব্যাটারি ব্যাকআপ সবচেয়ে বেশি। সঠিক ডিভাইস বেছে নেওয়া আপনার দৈনন্দিন ভ্রমণের প্রয়োজনের ওপর নির্ভর করে।",
     q:"Which laptop has the longest battery life?",r:"The black model",w:"The silver model"}
  ]},
  {t:"Telling a Story",s:[
    {x:"First, Joy missed his evening bus because of heavy office work. Then, dark clouds gathered and it started pouring rain. Finally, a kind colleague offered him a lift home in his car.",
     g:"প্রথমে, অফিসের ভারী কাজের কারণে জয় তার সন্ধ্যার বাস মিস করল। তারপর কালো মেঘ জমে মুষলধারে বৃষ্টি নামল। অবশেষে, এক দয়ালু সহকর্মী তাকে নিজের গাড়িতে বাড়ি পৌঁছে দিলেন।",
     q:"How did Joy finally get home?",r:"A colleague gave him a lift",w:"He walked in the rain"},
    {x:"Although Lina felt exhausted after returning from college, she completed her assignment first. After that, she packed her bag for the next morning because she had an early presentation.",
     g:"কলেজ থেকে ফিরে লিনা ক্লান্ত বোধ করলেও সে আগে তার অ্যাসাইনমেন্ট শেষ করল। এরপর সে পরের সকালের জন্য ব্যাগ গুছিয়ে রাখল কারণ সকালে তার একটি প্রেজেন্টেশন ছিল।",
     q:"Why did Lina pack her bag at night?",r:"She had an early presentation",w:"She was going on holiday"}
  ]},
  {t:"Conditionals (If Clauses)",s:[
    {x:"If it rains heavily tomorrow morning, we will hold our team meeting online instead of travelling to the branch. Planning ahead saves everyone time and trouble.",
     g:"যদি আগামীকাল সকালে ভারী বৃষ্টি হয়, তবে আমরা ব্রাঞ্চে যাওয়ার বদলে অনলাইনে টিম মিটিং করব। আগে থেকে পরিকল্পনা করলে সবার সময় ও ঝামেলা বাঁচে।",
     q:"What will happen if it rains tomorrow?",r:"They will hold the meeting online",w:"They will cancel work for a month"},
    {x:"If I had a million rupees, I would build a modern digital learning centre for village students. Even without that money, I still teach free English classes every Sunday.",
     g:"আমার কাছে যদি দশ লক্ষ টাকা থাকত, তবে আমি গ্রামের ছাত্রছাত্রীদের জন্য একটি আধুনিক ডিজিটাল লার্নিং সেন্টার বানাতাম। সেই টাকা না থাকলেও আমি প্রতি রবিবার বিনামূল্যে ইংরেজি ক্লাস করাই।",
     q:"What does the speaker do every Sunday?",r:"Teaches free English classes",w:"Travels abroad"}
  ]},
  {t:"Passive Voice in Daily Life",s:[
    {x:"The Victoria Memorial in Kolkata was built with white Makrana marble over a century ago. Today, it is visited by thousands of tourists and students every single week.",
     g:"কলকাতার ভিক্টোরিয়া মেমোরিয়াল এক শতাব্দীরও আগে সাদা মাকরানা মার্বেল দিয়ে নির্মিত হয়েছিল। আজ প্রতি সপ্তাহে হাজার হাজার পর্যটক ও ছাত্রছাত্রী এটি দেখতে আসেন।",
     q:"What material was used to build the Victoria Memorial?",r:"White Makrana marble",w:"Red sandstone"},
    {x:"In our bakery, fresh whole-wheat bread is baked every morning at five o'clock. All orders are packed neatly in eco-friendly paper bags before delivery.",
     g:"আমাদের বেকারিতে প্রতিদিন ভোর পাঁচটায় টাটকা আটার পাউরুটি সেঁকা হয়। ডেলিভারির আগে সমস্ত অর্ডার পরিবেশবান্ধব কাগজের ব্যাগে সুন্দরভাবে প্যাক করা হয়।",
     q:"How are all orders packed before delivery?",r:"In eco-friendly paper bags",w:"In plastic boxes"}
  ]},
  {t:"Reported Speech",s:[
    {x:"Tina told her brother that she was feeling exhausted after her long exam. He kindly suggested that she should drink warm milk and go to bed early.",
     g:"টিনা তার ভাইকে বলল যে দীর্ঘ পরীক্ষার পর সে খুব ক্লান্ত বোধ করছে। সে স্নেহের সাথে পরামর্শ দিল যে তার গরম দুধ খেয়ে তাড়াতাড়ি ঘুমিয়ে পড়া উচিত।",
     q:"What did Tina's brother suggest?",r:"Go to bed early",w:"Study all night"},
    {x:"During the final call, the HR manager asked if I could join the Kolkata office on Monday. I replied cheerfully that I would be delighted to start on time.",
     g:"চূড়ান্ত কলে এইচআর ম্যানেজার জিজ্ঞাসা করলেন আমি সোমবার কলকাতা অফিসে যোগ দিতে পারব কিনা। আমি আনন্দের সাথে উত্তর দিলাম যে সময়মতো শুরু করতে পারলে আমি খুব খুশি হব।",
     q:"When did the HR manager ask the speaker to join?",r:"On Monday",w:"Next year"}
  ]},
  {t:"Technology & Environment",s:[
    {x:"Many young people enjoy using social media, but spending too many hours online can harm our sleep and concentration. Using apps mindfully for learning is a much smarter habit.",
     g:"অনেক তরুণ-তরুণী সোশ্যাল মিডিয়া ব্যবহার করতে ভালোবাসে, কিন্তু অনলাইনে অতিরিক্ত ঘণ্টা কাটালে আমাদের ঘুম ও মনোযোগের ক্ষতি হতে পারে। শেখার জন্য সচেতনভাবে অ্যাপ ব্যবহার করা অনেক বুদ্ধিমানের কাজ।",
     q:"What can spending too many hours online harm?",r:"Sleep and concentration",w:"Internet speed"},
    {x:"Plastic waste is choking our rivers and drains. We must avoid single-use plastic bags, carry cloth bags to the market, and encourage our neighbours to recycle.",
     g:"প্লাস্টিক বর্জ্য আমাদের নদী ও নর্দমা বন্ধ করে দিচ্ছে। আমাদের একবার ব্যবহারযোগ্য প্লাস্টিক ব্যাগ এড়িয়ে চলতে হবে, বাজারে কাপড়ের ব্যাগ নিতে হবে এবং প্রতিবেশীদের রিসাইকেল করতে উৎসাহিত করতে হবে।",
     q:"What should we carry to the market?",r:"Cloth bags",w:"Single-use plastic bags"}
  ]},
  {t:"Relative Clauses",s:[
    {x:"The woman who lives next door is a dedicated nurse at the district hospital. Yesterday she lent me a fascinating book that explains how astronauts live in space.",
     g:"পাশের বাড়িতে যে মহিলা থাকেন, তিনি জেলা হাসপাতালের একজন নিবেদিতপ্রাণ নার্স। গতকাল তিনি আমাকে একটি চমৎকার বই ধার দিয়েছেন যা মহাকাশচারীরা কীভাবে মহাকাশে থাকেন তা ব্যাখ্যা করে।",
     q:"What is the neighbour's profession?",r:"A nurse",w:"An astronaut"},
    {x:"My uncle, who works as an engineer in Bengaluru, sent me a stainless steel wristwatch which keeps accurate time. It is the most thoughtful gift that I have ever received.",
     g:"আমার কাকা, যিনি বেঙ্গালুরুতে ইঞ্জিনিয়ার হিসেবে কাজ করেন, আমাকে একটি স্টেইনলেস স্টিলের হাতঘড়ি পাঠিয়েছেন যা একদম নিখুঁত সময় দেয়। এটি আমার পাওয়া সবচেয়ে সুন্দর উপহার।",
     q:"Where does the speaker's uncle work?",r:"In Bengaluru",w:"In London"}
  ]},
  {t:"News & Balanced Debate",s:[
    {x:"Despite heavy monsoon traffic on the main highway, the morning shuttle bus arrived right on time. However, many office commuters requested extra buses during peak hours.",
     g:"প্রধান সড়কে বর্ষার ভারী যানজট সত্ত্বেও সকালের শাটল বাসটি একদম সময়মতো পৌঁছেছিল। তবে অনেক অফিস যাত্রী ব্যস্ত সময়ে অতিরিক্ত বাস চালানোর অনুরোধ জানিয়েছেন।",
     q:"What did office commuters request?",r:"Extra buses during peak hours",w:"Fewer buses"},
    {x:"Online shopping offers doorstep delivery and great discounts. On the other hand, supporting small local shopkeepers keeps our neighbourhood economy strong and personal.",
     g:"অনলাইন কেনাকাটা বাড়ির দোরগোড়ায় ডেলিভারি এবং দারুণ ছাড় দেয়। অন্যদিকে, ছোট স্থানীয় দোকানদারদের সমর্থন করলে আমাদের পাড়ার অর্থনীতি শক্তিশালী ও আন্তরিক থাকে।",
     q:"What keeps the neighbourhood economy strong?",r:"Supporting small local shopkeepers",w:"Closing local markets"}
  ]},
  {t:"Job Interview Mastery",s:[
    {x:"When the panel asked, 'Tell me about yourself,' I replied calmly that I had over seven years of experience in MIS and data management, and that I thrive under tight deadlines.",
     g:"প্যানেল যখন জিজ্ঞাসা করল, 'আপনার সম্পর্কে বলুন,' আমি শান্তভাবে উত্তর দিলাম যে এমআইএস এবং ডেটা ম্যানেজমেন্টে আমার সাত বছরেরও বেশি অভিজ্ঞতা আছে, এবং কঠিন সময়সীমার মধ্যেও আমি ভালো কাজ করি।",
     q:"How many years of MIS experience did the speaker mention?",r:"Over seven years",w:"One year"},
    {x:"My greatest strength is building automated trackers that save hours of manual work. My weakness was spending too long perfecting tiny details, but I now use strict priority lists.",
     g:"আমার সবচেয়ে বড় শক্তি হলো অটোমেটেড ট্র্যাকার তৈরি করা যা ঘণ্টার পর ঘণ্টা ম্যানুয়াল কাজ বাঁচায়। আমার দুর্বলতা ছিল ছোটখাটো খুঁটিনাটি নিখুঁত করতে বেশি সময় নেওয়া, তবে এখন আমি কঠোর অগ্রাধিকার তালিকা ব্যবহার করি।",
     q:"What is the speaker's greatest strength?",r:"Building automated trackers",w:"Arriving late"}
  ]},
  {t:"Presentations & Meetings",s:[
    {x:"Good afternoon, everyone. Firstly, I will review our monthly cash management metrics. Secondly, I will highlight two operational bottlenecks, and finally, I will propose an automated solution.",
     g:"সবাইকে শুভ অপরাহ্ন। প্রথমত, আমি আমাদের মাসিক ক্যাশ ম্যানেজমেন্ট পরিসংখ্যান পর্যালোচনা করব। দ্বিতীয়ত, দুটি কাজের বাধা তুলে ধরব এবং সবশেষে একটি স্বয়ংক্রিয় সমাধান প্রস্তাব করব।",
     q:"What will the speaker propose at the end?",r:"An automated solution",w:"A holiday"},
    {x:"To summarise, branch efficiency rose by fifteen per cent this quarter. Having said that, we must continue training new staff so our service quality remains consistently high.",
     g:"সংক্ষেপে, এই ত্রৈমাসিকে শাখার দক্ষতা পনেরো শতাংশ বেড়েছে। তা সত্ত্বেও, আমাদের নতুন কর্মীদের প্রশিক্ষণ চালিয়ে যেতে হবে যাতে সেবার মান সবসময় উন্নত থাকে।",
     q:"By how much did branch efficiency rise?",r:"Fifteen per cent",w:"Five per cent"}
  ]},
  {t:"Polite Negotiation",s:[
    {x:"We would be happy to offer a ten per cent corporate discount if your company signs an annual service agreement. Would you consider starting from the first of next month?",
     g:"আপনার কোম্পানি যদি বার্ষিক পরিষেবা চুক্তিতে স্বাক্ষর করে, তবে আমরা দশ শতাংশ কর্পোরেট ছাড় দিতে পারলে খুশি হব। আপনি কি আগামী মাসের এক তারিখ থেকে শুরু করার কথা বিবেচনা করবেন?",
     q:"What is offered for an annual agreement?",r:"A ten per cent discount",w:"Free laptops"},
    {x:"I appreciate your urgency, but I am afraid completing the full software migration by tomorrow is unrealistic. Could we perhaps extend the deadline until Friday afternoon?",
     g:"আমি আপনার জরুরি প্রয়োজনটা বুঝছি, কিন্তু আগামীকালের মধ্যে সম্পূর্ণ সফটওয়্যার মাইগ্রেশন শেষ করা বাস্তবসম্মত নয়। আমরা কি সময়সীমা শুক্রবার বিকেল পর্যন্ত বাড়াতে পারি?",
     q:"Until when does the speaker ask to extend the deadline?",r:"Friday afternoon",w:"Next year"}
  ]},
  {t:"Culture & Subtle Humour",s:[
    {x:"In British culture, people love queuing patiently and talking about the weather. If a British colleague says, 'That is an interesting idea,' they might politely mean they disagree!",
     g:"ব্রিটিশ সংস্কৃতিতে মানুষ ধৈর্য ধরে লাইনে দাঁড়াতে এবং আবহাওয়া নিয়ে কথা বলতে ভালোবাসে। কোনো ব্রিটিশ সহকর্মী যদি বলেন, 'এটি একটি আকর্ষণীয় ধারণা,' তবে ভদ্রভাবে তিনি দ্বিমতও পোষণ করতে পারেন!",
     q:"What do British people love talking about?",r:"The weather",w:"Their salaries"},
    {x:"Because the chief guest's flight was delayed by fog, we had to put off the morning session by an hour. Fortunately, everyone turned up on time for the afternoon workshop.",
     g:"কুয়াশার কারণে প্রধান অতিথির ফ্লাইট দেরি হওয়ায় আমাদের সকালের সেশন এক ঘণ্টা পিছিয়ে দিতে হয়েছিল। সৌভাগ্যবশত, বিকেলের কর্মশালায় সবাই সময়মতো হাজির হয়েছিলেন।",
     q:"Why was the morning session postponed?",r:"The flight was delayed by fog",w:"Nobody came"}
  ]},
  {t:"Everyday Idioms",s:[
    {x:"Because Nadia practised speaking English every day, the oral interview was a piece of cake for her. Her friend, however, felt under the weather and rescheduled his slot.",
     g:"নাদিয়া প্রতিদিন ইংরেজি বলার অভ্যাস করায় মৌখিক ইন্টারভিউ তার কাছে একদম জলভাত ছিল। তবে তার বন্ধুর শরীর একটু খারাপ থাকায় সে তার সময় বদলে নেয়।",
     q:"What does 'a piece of cake' mean here?",r:"Very easy",w:"Very sweet"},
    {x:"To break the ice at the new training workshop, the facilitator shared a funny travel story. Soon all participants were chatting as if they had known each other for years.",
     g:"নতুন প্রশিক্ষণ কর্মশালায় জড়তা কাটাতে প্রশিক্ষক একটি মজার ভ্রমণের গল্প শোনালেন। শীঘ্রই সব অংশগ্রহণকারী এমনভাবে গল্প জুড়ল যেন তারা বহু বছর ধরে একে অপরকে চেনে।",
     q:"Why did the facilitator share a funny story?",r:"To break the ice and relax people",w:"To end the workshop early"}
  ]},
  {t:"Master Debate & Leadership",s:[
    {x:"Whereas some critics fear that artificial intelligence will replace human workers, others argue that AI empowers people to work smarter. Ultimately, technology succeeds when guided by human ethics.",
     g:"যেখানে কিছু সমালোচক আশঙ্কা করেন যে কৃত্রিম বুদ্ধিমত্তা মানুষের কাজের জায়গা নেবে, সেখানে অন্যরা যুক্তি দেন যে এআই মানুষকে আরও বুদ্ধিমত্তার সাথে কাজ করতে সক্ষম করে। শেষ পর্যন্ত, মানবিক নৈতিকতা দ্বারা পরিচালিত হলেই প্রযুক্তি সফল হয়।",
     q:"When does technology succeed according to the speaker?",r:"When guided by human ethics",w:"When humans stop learning"},
    {x:"Not only did the new digital workflow reduce paper waste, but it also improved customer response times. Nevertheless, true leadership requires listening to team feedback every step of the way.",
     g:"নতুন ডিজিটাল কর্মপদ্ধতি শুধু কাগজের অপচয় কমায়নি, বরং গ্রাহকদের উত্তর দেওয়ার সময়ও উন্নত করেছে। তবুও, প্রকৃত নেতৃত্বের জন্য প্রতিটি পদক্ষেপে দলের মতামত শোনা প্রয়োজন।",
     q:"What does true leadership require?",r:"Listening to team feedback",w:"Ignoring the team"}
  ]}
];

var BN=`‘আমি ভালো আছি’ = I am fine। am/is/are মানে ‘হওয়া/থাকা’। I → am, he/she/it → is, you/we/they → are।
my = আমার, his = তার (ছেলে), her = তার (মেয়ে)। He is my brother. She is my sister।
সময় বলতে It is + সময়। It is seven o’clock। সংখ্যার পরে বহুবচন: two pens।
he/she/it-এর সঙ্গে verb-এ s/es: She likes tea। না-বোধক: She does not like eggs।
রোজকার অভ্যাস = Simple Present। I get up at six. He gets up at six।
there is = একটা আছে, there are = অনেকগুলো আছে। There is a park. There are trees।
How much = কত (দাম), How many = কতগুলো (গুনতে পারি)। How many apples?
এখন যা ঘটছে = am/is/are + verb-ing। He is reading।
অতীত: verb-এ -ed। visited। ব্যতিক্রম: go → went, see → saw।
turn left = বাঁ দিকে ঘুরুন, turn right = ডান দিকে, go straight = সোজা যান।
should = উচিত, must = অবশ্যই। You should rest।
will = এখনই ঠিক করা, going to = আগে থেকে ঠিক করা। I am going to visit Darjeeling।
have/has + verb-এর তৃতীয় রূপ = জীবনের অভিজ্ঞতা। I have visited Delhi।
was/were + verb-ing = অতীতে কিছু চলছিল। I was reading when he came।
মত দিতে: I think… / In my opinion… / I agree / I disagree।
ভদ্র অনুরোধে could/would: Could you help me? ‘Can’-এর চেয়ে বেশি ভদ্র।
ছোট শব্দে -er: bigger। বড় শব্দে more: more useful। সবচেয়ে = the -est / the most।
গল্প বলতে: first, then, after that, finally। কারণ = because।
If + present, will… (সম্ভাব্য)। If + past, would… (কাল্পনিক)।
Passive: কাজটা মুখ্য, কে করল গৌণ। was built, is made (is/was + verb-এর তৃতীয় রূপ)।
অন্যের কথা জানাতে tense এক ধাপ পিছোয়: is → was। She said that she was tired।
enjoy + verb-ing, want + to + verb। I enjoy reading। I want to read।
who = মানুষ, which = জিনিস, that = দুটোতেই। The man who called is my uncle।
বিপরীত ভাব জুড়তে: although, despite, however, on the other hand।
ইন্টারভিউয়ে পুরো বাক্যে উত্তর দিন, উদাহরণ দিন। I have seven years’ experience in MIS।
বক্তৃতায় পথ-নির্দেশক শব্দ: Firstly, Secondly, To summarise।
নরম সুরে বলুন: Would you consider…? I am afraid that…
Phrasal verb: put off = পিছিয়ে দেওয়া, turn up = হাজির হওয়া। জোড়াটা মুখস্থ করুন।
Idiom-এর আক্ষরিক নয়, ভাবার্থ ধরুন: a piece of cake = জলভাত / খুব সহজ।
জোরালো যুক্তি: Whereas, Not only… but also, Nevertheless, Moreover।`.split("\n");

var TP=`Greetings,Introducing yourself,Alphabet,Colours,Days of the week,Months,Nationalities,Classroom items,Saying thank you,Saying goodbye,Introducing family,Asking names,Spelling your name,Polite words,Greeting by time,Meeting a teacher,First day in class,Asking for help politely
Family,Parents’ jobs,Friends,Pets,Body parts,Describing people,Clothes,Birthday,Neighbours,Favourite person,Siblings,Grandparents,Describing home life,Family photos,Relatives,Describing a friend,Family dinner,Helping at home
Numbers and Time,Telling the time,Dates,Prices,Phone numbers,Age,Ordinal numbers,Weekly timetable,Measurements,Counting objects,Shopping prices,Bus numbers,Clock times,Age of people,Date of birth,Counting money,Train timings,Exam schedule
Food,Fruits,Drinks,Breakfast,Cooking,Restaurant menu,Likes and dislikes,Street food,Festival food,Healthy eating,Tea and snacks,Ordering online food,Sweets,Cooking rice,Grocery list,Table manners,Bengali dishes,Street tea stall
Daily Routine,Morning habits,School day,Weekend,Hobbies,Sports,Chores,Bedtime,Transport,Frequency words,Wake-up time,Lunch break,Going to school,Evening plans,Study habits,Free time,Sunday routine,Commuting to work
Home and Places,Rooms,Furniture,My village or city,Park,Bank and post office,Hospital,Library,Market,Weather,Neighbourhood,Describing a street,Temple or mosque,Railway station,Cinema,Hotel,Rooftop terrace,Local bazaar
Shopping,Bargaining,Clothes sizes,Supermarket,Online shopping,Gifts,Returning items,Money,Bakery,Electronics,Vegetable market,Discounts,Paying by UPI,Mobile recharge,Festival shopping,Complaining politely,Bookshop,Buying a watch
Right Now,Phone chat,Weather today,Describing a picture,Cooking now,Party,Traffic,Playground,Cricket match,Rainy day,Watching TV,Making tea,Waiting for a bus,On a call,Studying now,Local train rush,Evening walk
Yesterday,Last holiday,Childhood,A bad day,A trip,Wedding,Lost item,Last weekend,Famous event,School memory,First day of school,Past hobbies,A festival,Last year,An accident,Old friends,Picnic memory,Childhood game
Directions and Travel,Asking the way,Bus and train,Airport,Hotel booking,Tickets,Taxi,Tourist spots,Maps,Lost in a city,Metro rides,Booking a train,Hotel check-in,At customs,Rickshaw and auto,Asking for help,Hill station trip,River ferry ride
Health,At the doctor,Pharmacy,Headache and fever,Healthy habits,Sports injury,Dentist,Sleep,Mental wellbeing,Emergency call,Fever,Hospital visit,Yoga,Medicine names,Diet,Visiting a sick friend,Morning walk,Drinking water
Future Plans,Next holiday,New year resolutions,Career goals,Weekend plans,Exam plans,Weather forecast,Wedding plans,Moving house,Dream life,Next year,Dream job,Planning a party,Studying abroad,Buying a house,Retirement,Starting a business,Learning a new skill
Experiences,Places visited,Never have I ever,Learning a skill,Jobs done,Books and films,Food tried,Achievements,Travel stories,Cultural events,Job experience,First time ever,Lessons learned,Famous people met,Hobbies,Volunteering,Overcoming fear,Memorable journey
School and Work,Office life,Meetings,Colleagues,Interruptions,Exams,Teachers,Deadlines,Part-time job,Interview basics,Class presentation,Group project,Office timings,Report writing,Asking for leave,Lunch with colleagues,Computer skills,Teamwork at office
Opinions,Social media,Education,City vs village,Fast food,Sports,Pets,Mobile phones,Fashion,Public transport,Education system,Online classes,Healthy food,Cinema,Marriage,Money,Reading vs scrolling,AI in daily life
Calls and Emails,Booking by phone,Complaints,Leaving messages,Formal emails,Invitations,Customer service,Appointments,Replying to offers,Thank-you notes,Email greetings,Attachments,Following up,Apologising,Meeting requests,Out-of-office,Client follow-up,Polite reminder
Comparisons,Cities,Phones,Seasons,Transport,Foods,Sports,Jobs,Countries,Past vs present,Rivers,Festivals,Sweets,Old vs new,Rich vs poor,Mobile brands,Books vs movies,Train vs bus
Telling a Story,Funny incident,Fairy tale,Adventure,Mystery,A hero,Travel mishap,Childhood tale,News story,Dream,Ghost story,Folk tale,Moral story,Sports story,Friendship story,Rescue,Rainy night story,Unexpected help
Conditionals,Travel what-ifs,Lottery,Giving advice,Weather rules,Science facts,Regrets,Promises,Warnings,Job choices,Exam what-ifs,Health advice,Travel plans,Business ideas,Wishes,Rules,If I were PM,Time travel
Passive Voice,Famous buildings,Inventions,Factories,Food production,History,News reports,Rules and signs,Films,Crime news,Roads and bridges,Mobile phones,Newspapers,Medicines,Cars,Awards,How tea is made,Historical monuments
Reported Speech,Gossip,Interviews,Instructions,Messages,News,Meetings,Complaints,Promises,Rumours,Phone messages,Teacher’s advice,Doctor’s advice,Customer calls,Interview questions,Announcements,Boss’s instructions,Parent’s advice
Technology and Environment,AI,Social media,Climate change,Recycling,Electric cars,Online safety,Renewable energy,Space,Smart homes,Mobile addiction,Pollution,Water saving,Online banking,Digital India,Learning with apps,Cyber fraud safety,Green energy
Relative Clauses,Describing people,Describing places,Favourite things,Heroes,Inventions,Neighbours,Books,Teachers,Famous people,Describing a house,Doctors,Footballers,Songs,Festivals,Relatives,A role model,My best friend
News and Debate,Politics basics,Economy,Education reform,Health,Crime,Sports news,Social issues,Technology ethics,Media bias,Election words,Rising prices,Jobs,Farming,Women’s safety,Road safety,Fake news,Youth employment
Job Interview,Introducing yourself,Strengths,Weaknesses,CV,Salary talk,Teamwork,Handling stress,Questions to ask,Follow-up email,Greeting the panel,Dress code,Weakest area,Career gap,Why leave job,Closing the interview,Technical skills,Leadership example
Presentations and Meetings,Opening a talk,Charts,Q and A,Agenda,Reports,Team updates,Disagreeing,Summarising,Closing,Slide design,Handling questions,Teamwork,Targets,Budget,Thank-you speech,Project pitch,Monthly MIS review
Negotiation,Prices,Contracts,Deadlines,Salary,Rent,Compromise,Refusing politely,Offers,Partnerships,Buying a car,Hiring a team,Vendor talks,Discount,Late payment,Closing a deal,Freelance rates,Service agreement
Culture and Humour,British manners,American culture,Festivals,Jokes,Sarcasm,Food customs,Slang,Sports culture,Etiquette,Indian English,Cricket talk,Weddings,Movies,Greetings,Gestures,Durga Puja culture,Tea culture
Idioms,Weather idioms,Money idioms,Body idioms,Animal idioms,Work idioms,Food idioms,Love idioms,Time idioms,Proverbs,Time idioms,Colour idioms,Sports idioms,Sayings,Slang,Proverbs,Office idioms,Exam idioms
Master Debate,Free speech,AI and jobs,Globalisation,Education,Climate,Social media,Ethics,Privacy,Future of work,Philosophy,Poetry,Law,Economy,Science,Public speaking,Leadership ethics,Human vs AI`.split("\n");

function map(){
  var n = Object.keys(done).length, tc = Object.keys(tdone).length;
  var h = headerBar("🗺️ 30 Levels", n+"/30 লেভেল · "+tc+" টপিক");
  h += "<div class='bar'><i style='width:"+(n/30*100)+"%'></i></div>";
  STG.forEach(function(g){
    h += "<div class='stg' style='color:"+g[3]+"'>"+g[2]+"</div><div class='grid'>";
    for(var i = g[0]; i <= g[1]; i++){
      h += "<button class='lv"+(done[i]?" d":"")+"' style='--c:"+g[3]+"' onclick='openL("+i+")'>"+i+"<i>"+(done[i]?"✓":"")+"</i></button>";
    }
    h += "</div>";
  });
  A.innerHTML = h;
}

function openL(i){ L = i; S = 0; story(); }

function story(){
  var d = D[L-1], s = d.s[S]; ok = false;
  var topics = TP[L-1].split(",");
  var gb = ACC=="en-GB", ac = gb?"British accent":"American accent", ch = gb?"BBC Learning English":"VOA Learning English";
  var q = function(str){ return "https://www.youtube.com/results?search_query="+encodeURIComponent(str); };

  var h = headerBar("Level "+L+": "+d.t, "Story "+(S+1)+"/2", "map()");

  /* Clean 3-State Video Stage right inside every Lesson! */
  h += renderVideoStage(s.x, s.g);

  /* Prominent Encouraging Live Conversation Tab/Card inside EVERY Lesson */
  h += "<div class='card' style='border:1.5px solid var(--pri2)'>"+
    "<div class='row' style='margin:0'><span class='badge'>🎙️ In-Lesson Live Madam</span></div>"+
    "<h2 style='margin-top:6px'>এই লেসনের ওপর Miss Emma-র সাথে কথা বলুন</h2>"+
    "<p class='mu' style='font-size:13px;margin:2px 0 8px'>ম্যাডাম নিজেই আপনাকে উৎসাহ দিয়ে <b>"+esc(d.t)+"</b> নিয়ে কথা বলাবেন এবং ভুল হলে ঠিক করে দেবেন।</p>"+
    "<div class='row' style='margin:0'>"+
      "<button class='btn' style='flex:1' onclick='launchLessonLiveTalk("+L+")'>🎥 Live Conversation শুরু করুন</button>"+
      "<button class='btn g sm' onclick='openMediaSetup()'>📷 Media</button>"+
    "</div>"+
  "</div>";

  h += "<div class='tip'>💡 <b>সহজ গ্রামার সূত্র:</b> "+BN[L-1]+"</div>";

  /* Enriched Story Card (English + Bengali) */
  h += "<div class='card'>"+
    "<span class='badge'>📖 Meaningful Story "+(S+1)+"/2</span>"+
    "<div class='story-en'>"+esc(s.x)+"</div>"+
    "<div class='story-bn'>🇮🇳 "+esc(s.g)+"</div>"+
    "<div class='row'>"+
      "<button class='btn sm' onclick='playStory(1)'>🔊 English শুনুন</button>"+
      "<button class='btn g sm' onclick='playStory(0.68)'>🐢 ধীরে</button>"+
      "<button class='btn g sm' onclick='sb(D["+(L-1)+"].s["+S+"].g)'>🗣️ বাংলা শুনুন</button>"+
    "</div>"+
  "</div>";

  /* Story Q&A */
  h += "<div class='card'><b>❓ "+esc(s.q)+"</b>"+opts(s)+
    "<div class='row' style='margin-top:8px'><input id='in' placeholder='উত্তর বলুন 🎤 বা লিখুন…'><button class='btn' id='mic'>🎤</button></div>"+
    "<div class='row'><button class='btn teal sm' onclick='chk(inp())'>✅ Check Answer</button></div>"+
    "<div id='fb'></div></div>";

  /* 18 Clickable Sub-Topics per Level */
  h += "<div class='card'><b>💬 এই লেভেলের ১৮টি আলোচনার বিষয় (ট্যাপ করলেই লাইভ কথা শুরু হবে)</b><div class='row'>";
  topics.forEach(function(tp, idx){
    var key = L+"_"+idx, isD = !!tdone[key];
    h += "<button class='tchip"+(isD?" done":"")+"' onclick='tdone[\""+key+"\"]=1;save();startTopicAI(\""+esc(tp)+"\",\"Level "+L+" ("+esc(d.t)+"): "+esc(s.x)+"\")'>"+(isD?"✅ ":"🎙️ ")+esc(tp)+"</button>";
  });
  h += "</div></div>";

  /* YouTube Videos */
  h += "<div class='card'><b>📺 ভিডিও দেখে শিখুন</b><div class='row'>"+
    "<a class='vb' target='_blank' rel='noopener' href='"+q("learn English "+d.t+" cartoon "+ac)+"'>🎬 কার্টুন</a>"+
    "<a class='vb' target='_blank' rel='noopener' href='"+q("English "+d.t+" conversation "+ac)+"'>😂 কথোপকথন</a>"+
    "<a class='vb' target='_blank' rel='noopener' href='"+q(ch+" "+d.t)+"'>🎓 লেসন</a>"+
  "</div></div>";

  A.innerHTML = h;
  applyStageMedia("idle");
  document.getElementById("mic").onclick = function(){ startSingleMic("in", function(t){ chk(t); }); };
  playStory(1);
}

function launchLessonLiveTalk(lv){
  var d = D[lv-1];
  startTopicAI(d.t, "Level " + lv + " Lesson (" + d.t + "). Story: " + d.s[0].x + " Grammar rule: " + BN[lv-1]);
}

function playStory(r){
  var s = D[L-1].s[S];
  say(s.x, r, null, s.g);
}
function inp(){ return document.getElementById("in").value; }
function opts(s){
  var a = [s.r, s.w]; if((L+S)%2) a.reverse();
  return a.map(function(o){ return "<button class='opt' onclick='pick(this.textContent)'>"+esc(o)+"</button>"; }).join("");
}
function pick(t){ good(t.trim().toLowerCase() == D[L-1].s[S].r.toLowerCase()); }
function norm(t){ return t.toLowerCase().replace(/[^a-z0-9 ]/g," ").split(/\s+/).filter(Boolean); }
function chk(t){
  if(!t || ok) return;
  var s = D[L-1].s[S], u = norm(t), r = norm(s.r), w = norm(s.w);
  var st = /^(the|a|an|and|was|were|are|is|at|in|on|to|of)$/;
  var rc = r.filter(function(x){ return !st.test(x); }), wc = w.filter(function(x){ return !st.test(x) && r.indexOf(x)<0; });
  if(!rc.length) rc = r;
  var hr = rc.filter(function(x){ return u.indexOf(x)>-1; }).length;
  var hw = wc.filter(function(x){ return u.indexOf(x)>-1; }).length;
  good(hr >= Math.ceil(rc.length/2) && hr > hw);
}
function good(c){
  if(ok) return;
  var s = D[L-1].s[S], f = document.getElementById("fb");
  if(c){
    ok = true; addXP(10);
    say("Wonderful! You understood the story well.", 0.94, null, "শাবাশ! আপনি গল্পটি খুব ভালো বুঝেছেন।");
    f.innerHTML = "<div class='fb ok'>✅ দারুণ (+10 XP)! ঠিক উত্তর: <b>"+esc(s.r)+"</b></div>"+
      "<div class='row'><button class='btn' onclick='nextStory()'>"+(S?"লেভেল শেষ 🎉":"পরের গল্প →")+"</button></div>";
  }else{
    say("Good try! Listen to the story once more.", 0.92, null, "ভালো চেষ্টা! গল্পটি আরেকবার শুনে উত্তর দিন।");
    f.innerHTML = "<div class='fb bad'>❌ উত্তরটি ঠিক হয়নি। গল্পটি আরেকবার পড়ে ও শুনে চেষ্টা করুন।</div>";
  }
}
function nextStory(){
  if(S == 0){ S = 1; story(); }
  else{
    done[L] = 1; addXP(25);
    say("Congratulations! You have completed Level " + L + ".", 0.94);
    A.innerHTML = "<div class='card' style='text-align:center;margin-top:24px'><h1>🎉 Level "+L+" সম্পন্ন!</h1>"+
      "<p><b>"+esc(D[L-1].t)+"</b> — দুটো গল্পই সফলভাবে শেষ করেছেন (+25 XP)।</p>"+
      "<div class='row' style='justify-content:center'>"+
        "<button class='btn teal' onclick='launchLessonLiveTalk("+L+")'>🎥 Miss Emma-র সাথে কথা বলুন</button>"+
        (L<30 ? "<button class='btn' onclick='openL("+(L+1)+")'>Level "+(L+1)+" →</button>" : "")+
        "<button class='btn g' onclick='map()'>লেভেল ম্যাপ</button>"+
      "</div></div>";
  }
}

/* ================= 3. GRAMMAR TAB (14 BENGALI-MEDIUM CHAPTERS) ================= */
var GRAM=[
  {t:"1. Am / Is / Are এবং Was / Were",lv:"Starter · A1",rule:"বর্তমানে <b>am / is / are</b>, অতীতে <b>was / were</b> বসে। I → am/was, He/She/It → is/was, You/We/They → are/were।",ex:[["I am a student from West Bengal.","আমি পশ্চিমবঙ্গের একজন ছাত্র।"],["They were at the station yesterday.","তারা গতকাল স্টেশনে ছিল।"]],mistake:"❌ He are my brother.<br>✅ He <b>is</b> my brother.",q:"My parents ___ very proud of me.",opts:["is","are","am"],ans:"are"},
  {t:"2. Have / Has / Had (কারও কাছে থাকা)",lv:"Starter · A1",rule:"‘আছে’ বোঝাতে <b>have / has</b> এবং ‘ছিল’ বোঝাতে <b>had</b> বসে। He/She/It-এর সাথে <b>has</b> বসে।",ex:[["I have a smartphone.","আমার একটি স্মার্টফোন আছে।"],["Rina has two elder brothers.","রিনার দুজন দাদা আছে।"]],mistake:"❌ She have a new bag.<br>✅ She <b>has</b> a new bag.",q:"Rahul ___ a new bicycle.",opts:["have","has","having"],ans:"has"},
  {t:"3. Do / Does / Did এবং প্রশ্ন করা",lv:"Basic · A2",rule:"প্রশ্ন করতে <b>Wh-word + do/does/did + Subject + Verb (V1)</b> বসে। does/did বসলে verb-এ s বা -ed লাগে না।",ex:[["Where do you live?","তুমি কোথায় থাকো?"],["Why did you come late yesterday?","তুমি গতকাল দেরিতে কেন এসেছিলে?"]],mistake:"❌ Where did you went?<br>✅ Where did you <b>go</b>?",q:"Where ___ she work?",opts:["do","does","is"],ans:"does"},
  {t:"4. Simple Present Tense (রোজকার অভ্যাস)",lv:"Starter · A1",rule:"প্রতিদিনের অভ্যাসে Subject <b>He/She/It</b> হলে verb-এর শেষে <b>s বা es</b> যোগ হয়।",ex:[["I wake up at 6 AM every day.","আমি প্রতিদিন সকাল ৬টায় উঠি।"],["The sun rises in the east.","সূর্য পূর্ব দিকে ওঠে।"]],mistake:"❌ He go to office.<br>✅ He <b>goes</b> to office.",q:"Our train ___ at 8 AM.",opts:["leave","leaves","leaving"],ans:"leaves"},
  {t:"5. Continuous Tense (এখন চলছে)",lv:"Basic · A2",rule:"এখন ঘটছে বোঝাতে <b>am/is/are + verb-ing</b> বসে।",ex:[["I am practising spoken English now.","আমি এখন স্পোকেন ইংলিশ প্র্যাকটিস করছি।"],["It is raining outside.","বাইরে বৃষ্টি পড়ছে।"]],mistake:"❌ I going to market.<br>✅ I <b>am going</b> to market.",q:"Listen! Someone ___ at the door.",opts:["knocks","is knocking","knocked"],ans:"is knocking"},
  {t:"6. Simple Past Tense (অতীত ঘটনা)",lv:"Basic · A2",rule:"অতীতে হয়ে যাওয়া কাজে verb-এর 2nd form বসে (go→went, buy→bought, see→saw)।",ex:[["Yesterday I met my friend.","গতকাল বন্ধুর সাথে দেখা হয়েছিল।"],["She bought a nice sari.","সে একটি সুন্দর শাড়ি কিনেছিল।"]],mistake:"❌ Yesterday I go there.<br>✅ Yesterday I <b>went</b> there.",q:"Last Sunday we ___ to Diamond Harbour.",opts:["go","went","gone"],ans:"went"},
  {t:"7. Future: Will বনাম Going to",lv:"Basic · A2",rule:"তাৎক্ষণিক সিদ্ধান্তে <b>will</b>, আগে থেকে ঠিক করা পরিকল্পনায় <b>going to</b> বসে।",ex:[["I will help you.","আমি তোমাকে সাহায্য করব।"],["We are going to visit Darjeeling.","আমরা দার্জিলিং ঘুরতে যাচ্ছি।"]],mistake:"❌ I will going to call.<br>✅ I <b>am going to</b> call.",q:"Look at the dark clouds! It ___ rain.",opts:["is going to","will be","was"],ans:"is going to"},
  {t:"8. Present Perfect Tense",lv:"Confident · B1",rule:"এইমাত্র শেষ হওয়া কাজ বা অভিজ্ঞতায় <b>have/has + V3</b> বসে।",ex:[["I have finished my work.","আমি আমার কাজ শেষ করেছি।"],["Have you ever visited Delhi?","তুমি কি কখনো দিল্লি গিয়েছ?"]],mistake:"❌ I have saw that film.<br>✅ I have <b>seen</b> that film.",q:"She ___ just arrived.",opts:["have","has","is"],ans:"has"},
  {t:"9. Modal Verbs: Can, Could, Should, Must",lv:"Confident · B1",rule:"Modal verb-এর পরে সবসময় verb-এর মূল রূপ (V1) বসে। ভদ্র অনুরোধে <b>Could</b> ব্যবহার করুন।",ex:[["Could you please speak slowly?","আপনি কি দয়া করে ধীরে বলবেন?"],["You should practise daily.","তোমার প্রতিদিন প্র্যাকটিস করা উচিত।"]],mistake:"❌ You should to go.<br>✅ You should <b>go</b>.",q:"___ you please open the window?",opts:["Could","Should","Must"],ans:"Could"},
  {t:"10. Articles: A, An, The",lv:"Starter · A1",rule:"Vowel উচ্চারণ (অ, আ, ই, উ, এ, ও) হলে <b>an</b> (an hour, an honest man), নাহলে <b>a</b> (a university)। নির্দিষ্ট হলে <b>the</b>।",ex:[["He is an honest officer.","তিনি একজন সৎ অফিসার।"],["Please pass me the blue pen.","আমাকে নীল কলমটা দিন।"]],mistake:"❌ He is a honest man.<br>✅ He is <b>an</b> honest man.",q:"It takes ___ hour by train.",opts:["a","an","the"],ans:"an"},
  {t:"11. Prepositions: In, On, At",lv:"Basic · A2",rule:"ঘড়ির সময়ে <b>at</b>, বার/তারিখে <b>on</b>, মাস/বছর/ঋতুতে <b>in</b> বসে।",ex:[["Meeting starts at 10 AM.","মিটিং সকাল ১০টায় শুরু হয়।"],["Born on 12th September.","১২ই সেপ্টেম্বর জন্ম।"]],mistake:"❌ See you in Monday.<br>✅ See you <b>on</b> Monday.",q:"The interview is ___ Friday.",opts:["in","on","at"],ans:"on"},
  {t:"12. Conditionals & Passive Voice",lv:"Fluent · B2",rule:"If + Present, will + V1। Passive-এ <b>is/was + V3</b> বসে।",ex:[["If you practise, you will improve.","প্র্যাকটিস করলে উন্নতি করবে।"],["Tea is grown in Darjeeling.","দার্জিলিংয়ে চা উৎপন্ন হয়।"]],mistake:"❌ If it will rain.<br>✅ If it <b>rains</b>.",q:"Tea ___ grown in Darjeeling.",opts:["is","are","were"],ans:"is"}
];

function gramList(){
  var c = Object.keys(gdone).length;
  var h = headerBar("📘 সহজ Grammar", c+"/"+GRAM.length+" অধ্যায় সম্পন্ন");
  GRAM.forEach(function(g, i){
    h += "<div class='card' style='cursor:pointer' onclick='openGram("+i+")'>"+
      "<div class='row' style='margin:0'><span class='badge'>"+g.lv+"</span><div class='sp'></div>"+(gdone[i]?"<span>✅ সম্পন্ন</span>":"<span class='mu'>শিখুন →</span>")+"</div>"+
      "<h2 style='margin-top:6px'>"+g.t+"</h2></div>";
  });
  A.innerHTML = h;
}

function openGram(i){
  var g = GRAM[i];
  var h = headerBar("📘 Grammar পাঠ", g.lv, "gramList()");
  h += "<div class='card'><h2>"+g.t+"</h2><div class='tip'>"+g.rule+"</div><button class='btn' style='width:100%' onclick='liveGram("+i+")'>🎥 Live Madam-এর সাথে এই Grammar প্র্যাকটিস</button></div>";
  h += "<div class='card'><b>🗣️ উদাহরণ</b>";
  g.ex.forEach(function(e, idx){
    h += "<div style='padding:8px 0;border-bottom:1px solid var(--line)'>"+
      "<div class='story'><b>"+esc(e[0])+"</b></div><div class='mu' style='font-size:13px'>"+esc(e[1])+"</div>"+
      "<div class='row'><button class='btn sm' onclick='say(GRAM["+i+"].ex["+idx+"][0])'>🔊 English</button>"+
      "<button class='btn g sm' onclick='sb(GRAM["+i+"].ex["+idx+"][1])'>🗣️ বাংলা</button></div></div>";
  });
  h += "</div><div class='wtip'><b>⚠️ সাধারণ ভুল:</b><br>"+g.mistake+"</div>";
  h += "<div class='card'><b>✍️ কুইজ</b><p>"+esc(g.q)+"</p>"+
    g.opts.map(function(o){ return "<button class='opt' onclick='chkGram("+i+",\""+esc(o)+"\")'>"+esc(o)+"</button>"; }).join("")+
    "<div id='gfb'></div></div>";
  A.innerHTML = h;
}

function liveGram(i){ var g=GRAM[i]; startTopicAI("Grammar: "+g.t, "Grammar lesson: "+g.t+". Rule: "+String(g.rule).replace(/<[^>]+>/g," ")+". Ask the student to make their own sentences using this rule and correct them kindly."); }
function liveLetter(i){ var l=LT[i]; startTopicAI("Letter: "+l[0], "Letter writing practice: "+l[0]+". Ask the student to say the opening line, the main request and the closing out loud, then correct them kindly."); }
function chkGram(i, ans){
  var g = GRAM[i], f = document.getElementById("gfb");
  if(ans == g.ans){
    gdone[i] = 1; addXP(10); say("Correct! Well done.");
    f.innerHTML = "<div class='fb ok'>✅ সঠিক উত্তর (+10 XP): <b>"+esc(g.ans)+"</b></div>"+
      (i+1<GRAM.length ? "<button class='btn' onclick='openGram("+(i+1)+")'>পরের অধ্যায় →</button>" : "<button class='btn teal' onclick='gramList()'>সব অধ্যায়</button>");
  }else{
    say("Try again."); f.innerHTML = "<div class='fb bad'>❌ আবার চেষ্টা করুন।</div>";
  }
}

/* ================= 4. INTERVIEW TAB (STUDY ANSWERS + LIVE MOCK INTERVIEW) ================= */
var IVD=[
  ["Tell me about yourself.","আপনার সম্পর্কে কিছু বলুন।","Thank you for this opportunity. My name is [Your Name], and I am from West Bengal. I have completed my studies and have strong skills in communication and computer work. I am eager to contribute to your team."],
  ["Why do you want this job?","আপনি কেন এই চাকরিটি করতে চান?","This role matches my skills and career goals very well. Your company has a great reputation, and I believe I can add real value while learning from an experienced team."],
  ["What are your greatest strengths?","আপনার সবচেয়ে বড় শক্তি কী?","My greatest strengths are reliability, quick learning, and staying calm under pressure. I always complete my tasks on time with full accuracy."],
  ["What is your biggest weakness?","আপনার সবচেয়ে বড় দুর্বলতা কী?","Sometimes I spend extra time double-checking small details. However, I am now using priority checklists so that I stay both accurate and fast."],
  ["Why should we hire you?","আমরা আপনাকে কেন নিয়োগ করব?","You should hire me because I bring dedication, practical skills, and a positive attitude. I take ownership of my work and focus on results."],
  ["Where do you see yourself in five years?","আগামী ৫ বছরে নিজেকে কোথায় দেখতে চান?","In five years, I see myself growing into a senior, responsible role within this organisation and helping new team members succeed."],
  ["How do you handle work pressure?","আপনি কাজের চাপ কীভাবে সামলান?","I stay calm, break big tasks into smaller priorities, and complete them step by step without stress."],
  ["What are your salary expectations?","আপনার বেতনের প্রত্যাশা কেমন?","I am open to a fair package that matches industry standards and my skill set. My main focus is finding the right role to grow."]
];

function ivList(){
  var h = headerBar("🎯 Interview Master", "Study Answers & Live Mock");
  h += "<div class='card' style='border-color:var(--pri2)'>"+
    "<b>🎥 Miss Emma Live Mock Interview</b>"+
    "<p class='mu' style='font-size:12.5px;margin:4px 0 8px'>ম্যাডাম একের পর এক ৫টি প্রশ্ন করবেন, ভুল ধরবেন এবং ১০-এ স্কোর দেবেন।</p>"+
    "<button class='btn' style='width:100%' onclick='startMockInterview()'>🎙️ Start AI Mock Interview</button>"+
  "</div>";

  IVD.forEach(function(item, i){
    h += "<div class='card'><h2>"+(i+1)+". "+esc(item[0])+"</h2>"+
      "<div class='mu' style='font-size:12.5px;margin-bottom:6px'>🇮🇳 "+esc(item[1])+"</div>"+
      "<div class='tip'><b>✅ Sample Answer:</b><br>"+esc(item[2])+"</div>"+
      "<div class='row'>"+
        "<button class='btn g sm' onclick='say(IVD["+i+"][0])'>🔊 প্রশ্ন</button>"+
        "<button class='btn sm' onclick='say(IVD["+i+"][2])'>🔊 Answer</button>"+
        "<button class='btn teal sm' onclick='practiceSingleIV("+i+")'>🎥 Live Practice</button>"+
      "</div></div>";
  });
  A.innerHTML = h;
}

function practiceSingleIV(i){
  NAV.style.display = "flex";
  document.querySelectorAll(".nb").forEach(function(b){ b.classList.remove("act"); });
  document.getElementById("nb-ai").classList.add("act");
  TAB = "ai"; CUR_TOPIC = "Interview Practice"; MOCK_STATE = null; CHAT = [];
  CHAT.push({ role: "ai", text: IVD[i][0], bn: IVD[i][1], hint: IVD[i][2] });
  aiHome();
  speakAndAutoListen(IVD[i][0], IVD[i][1]);
}

function startMockInterview(){
  NAV.style.display = "flex";
  document.querySelectorAll(".nb").forEach(function(b){ b.classList.remove("act"); });
  document.getElementById("nb-ai").classList.add("act");
  TAB = "ai"; CUR_TOPIC = "Mock Interview"; MOCK_STATE = { idx: 0, score: 0 }; CHAT = [];
  var q = "Welcome to your mock interview! Question 1 of 5: " + IVD[0][0];
  CHAT.push({ role: "ai", text: q, bn: "প্রশ্ন ১/৫: " + IVD[0][1], hint: IVD[0][2] });
  aiHome();
  speakAndAutoListen(q, "প্রশ্ন ১/৫: " + IVD[0][1]);
}

function handleMockReply(txt){
  var res = analyzeSentence(txt);
  var pts = res.issues.length ? 1 : 2;
  MOCK_STATE.score += pts;
  addXP(pts * 5);
  var fb = res.issues.length
    ? "👏 <b>ভালো চেষ্টা (+1 পয়েন্ট):</b> "+esc(txt)+"<br>✅ <b>আরও ভালো উত্তর:</b> <b>"+esc(res.fixed)+"</b><br>💡 "+res.issues.join(" ")
    : "🌟 <b>চমৎকার উত্তর (+2 পয়েন্ট)!</b> <b>"+esc(res.fixed)+"</b>";
  CHAT.push({ role: "me", text: txt, ok: res.issues.length == 0, fb: fb, fixed: res.fixed });
  MOCK_STATE.idx++;
  if(MOCK_STATE.idx < 5){
    var nxt = IVD[MOCK_STATE.idx];
    var q = (res.issues.length ? "Good try! " : "Excellent answer! ") + "Question " + (MOCK_STATE.idx+1) + " of 5: " + nxt[0];
    CHAT.push({ role: "ai", text: q, bn: "প্রশ্ন " + (MOCK_STATE.idx+1) + "/5: " + nxt[1], hint: nxt[2] });
    aiHome();
    speakAndAutoListen(q, "প্রশ্ন " + (MOCK_STATE.idx+1) + "/5: " + nxt[1]);
  }else{
    var fin = "Mock interview completed! Your final score is " + MOCK_STATE.score + " out of 10. Keep practising!";
    CHAT.push({ role: "ai", text: fin, bn: "🎉 মক ইন্টারভিউ শেষ! আপনার স্কোর: " + MOCK_STATE.score + "/10।" });
    MOCK_STATE = null;
    aiHome();
    say(fin, 0.92, null, "🎉 মক ইন্টারভিউ শেষ! আপনার স্কোর: " + MOCK_STATE.score + "/10।");
  }
}

/* ================= 5. OFFICE & LETTER TAB ================= */
var OF=[
  ["Good morning, team. Let’s begin.","সুপ্রভাত সবাইকে। শুরু করা যাক।"],
  ["Could you send me the report by Friday?","শুক্রবারের মধ্যে রিপোর্টটা পাঠাতে পারবেন?"],
  ["Let me check and get back to you.","দেখে নিয়ে আপনাকে জানাচ্ছি।"],
  ["Please find the file attached.","ফাইলটা সঙ্গে দিলাম।"],
  ["Sorry for the delay.","দেরির জন্য দুঃখিত।"],
  ["Looking forward to hearing from you.","আপনার উত্তরের অপেক্ষায় রইলাম।"]
];

var LT=[
  ["Job Application","f","চাকরির আবেদন","I am writing to apply for the position of Executive advertised on your website.","apply,position"],
  ["Leave Application (Office)","f","অফিসে ছুটির আবেদন","I would like to request leave from 10 to 12 March due to a family function.","leave,from"],
  ["Sick Leave Application","f","অসুস্থতার ছুটি","I am unable to attend office as I am suffering from fever.","leave,fever"],
  ["Complaint to Service Provider","f","ইন্টারনেট/বিদ্যুৎ অভিযোগ","I wish to bring to your notice that my connection has been down for three days.","notice,days"],
  ["Inviting a Friend","i","বন্ধুকে নিমন্ত্রণ","I hope you are well. I am inviting you to my sister’s wedding.","invite,wedding"]
];

function moreHome(){
  var h = headerBar("💼 Office & ✉️ Letter", "অফিস ইংরেজি ও চিঠি");
  h += "<div class='row'><button class='btn' style='flex:1' onclick='moreHome()'>💼 Office English</button><button class='btn teal' style='flex:1' onclick='lt()'>✉️ Letter Checker</button></div>";
  OF.forEach(function(p, i){
    h += "<div class='card'><b class='story'>"+esc(p[0])+"</b><div class='mu'>"+esc(p[1])+"</div>"+
      "<div class='row'><button class='btn sm' onclick='say(OF["+i+"][0])'>🔊 English</button><button class='btn g sm' onclick='sb(OF["+i+"][1])'>🗣️ বাংলা</button></div></div>";
  });
  A.innerHTML = h;
}

var LI = 0;
function lt(){
  var h = headerBar("✉️ Letter Writing", "লিখুন, অ্যাপ ভুল ধরবে", "moreHome()");
  LT.forEach(function(l, i){
    h += "<button class='opt' onclick='lw("+i+")'>"+(i+1)+". "+esc(l[0])+"<br><small class='mu'>"+esc(l[2])+"</small></button>";
  });
  A.innerHTML = h;
}

function lw(i){
  LI = i; var l = LT[i], f = l[1]=="f";
  var h = headerBar(l[0], l[2], "lt()");
  h += "<div class='tip'>💡 শুরু করুন এভাবে:<br><b>"+esc(l[3])+"</b></div>"+
    "<textarea id='lw' rows='8' placeholder='"+(f?"Dear Sir/Madam,\n\nSubject: …\n\n…\n\nYours faithfully,\nআপনার নাম":"Dear Friend,\n\n…\n\nBest wishes,\nআপনার নাম")+"'></textarea>"+
    "<div class='row'><button class='btn' onclick='lc()'>✅ ভুল ধরুন</button><button class='btn teal' onclick='liveLetter("+i+")'>🎥 Live-এ বলে practice</button></div><div id='lr'></div>";
  A.innerHTML = h;
}

function lc(){
  var l = LT[LI], t = document.getElementById("lw").value, f = l[1]=="f", lo = t.toLowerCase();
  var w = t.trim().split(/\s+/).filter(Boolean).length, r = document.getElementById("lr");
  if(w < 5){ r.innerHTML = "<div class='fb bad'>আগে চিঠিটা লিখুন।</div>"; return; }
  var c = [
    [/^\s*dear\b/im.test(t), "সম্বোধন (Dear …)"],
    [/please|kindly|grateful|would like|thank/.test(lo), "ভদ্র শব্দ (please / would like)"],
    [/yours (sincerely|faithfully)|regards|best wishes/.test(lo), "শেষ সম্ভাষণ"]
  ];
  if(f) c.push([/^\s*subject\s*:/im.test(t), "Subject: লাইন"]);
  var okc = c.filter(function(x){ return x[0]; }).length;
  r.innerHTML = "<div class='card'><b>"+okc+"/"+c.length+" ঠিক আছে</b>"+c.map(function(x){ return "<div>"+(x[0]?"✅ ":"⚠️ ")+x[1]+"</div>"; }).join("")+"</div>";
  if(okc == c.length){ addXP(15); say("Excellent letter!"); }
}

/* ================= SINGLE MIC HELPER ================= */
function startSingleMic(inputId, onDone){
  var R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!R){ alert("এই ব্রাউজারে ভয়েস টাইপিং সাপোর্ট নেই। কিবোর্ডের Mic দিয়ে বলুন বা টাইপ করুন।"); return; }
  if(rec){ try{ rec.stop(); }catch(e){} return; }
  try{
    rec = new R(); rec.lang = ACC; rec.interimResults = false;
    var btn = document.getElementById("amic") || document.getElementById("mic");
    if(btn) btn.classList.add("rec");
    applyStageMedia("listening");
    rec.onresult = function(ev){
      var tr = ev.results[0][0].transcript;
      var el = document.getElementById(inputId);
      if(el) el.value = tr;
      applyStageMedia("idle");
      if(onDone) onDone(tr);
    };
    rec.onend = function(){ rec = null; applyStageMedia("idle"); document.querySelectorAll(".rec").forEach(function(b){ b.classList.remove("rec"); }); };
    rec.onerror = function(){ rec = null; applyStageMedia("idle"); document.querySelectorAll(".rec").forEach(function(b){ b.classList.remove("rec"); }); };
    rec.start();
  }catch(e){ rec = null; applyStageMedia("idle"); }
}

/* ================= BOOT ================= */
var sess = gj("emma_active_session");
if(sess && sess.code && verifyStudentCode(sess.code).ok){
  enterApp();
}else{
  login();
}
