import { auth, db, firebaseConfigured } from './firebase.js';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, query, where,
  orderBy, limit, onSnapshot, serverTimestamp, Timestamp, deleteDoc
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

const $ = id => document.getElementById(id);
const authView = $('authView'), appView = $('appView'), content = $('dashboardContent');
let currentUser = null, profile = null, activeUnsubscribers = [], qrTimer = null, scanner = null, activeSessionId = null, scannerBusy = false;
const courseCache = new Map();
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ids = arr => Array.isArray(arr) ? arr : [];
function toast(message){ const el=$('toast'); el.textContent=message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer=setTimeout(()=>el.classList.remove('show'),3200); }
function setMessage(message,error=true){ $('authMessage').textContent=message; $('authMessage').style.color=error?'#c34d5a':'#16865c'; }
function shell(title,eyebrow='OVERVIEW'){ $('pageTitle').textContent=title; $('pageEyebrow').textContent=eyebrow; }
function stat(label,value,foot=''){return `<article class="stat-card"><div class="stat-label">${esc(label)}</div><div class="stat-value">${esc(value)}</div><div class="stat-foot">${esc(foot)}</div></article>`;}
function dateLabel(value){if(!value)return '—';const d=value.toDate?value.toDate():new Date(value);return Number.isNaN(d.getTime())?'—':d.toLocaleString([],{dateStyle:'medium',timeStyle:'short'});}
function timestampMs(value){if(!value)return 0;const d=value.toDate?value.toDate():new Date(value);return Number.isNaN(d.getTime())?0:d.getTime();}
function newestFirst(rows){return rows.sort((a,b)=>timestampMs(b.createdAt)-timestampMs(a.createdAt));}
function randomToken(){const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return [...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');}
function csvDownload(rows,filename='classpulse-report.csv'){
  const csv=rows.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function clearListeners(){activeUnsubscribers.forEach(fn=>{try{fn();}catch{}});activeUnsubscribers=[];if(qrTimer)clearInterval(qrTimer);qrTimer=null;if(scanner){try{if(scanner.isScanning)scanner.stop().then(()=>scanner.clear()).catch(()=>{});else scanner.clear().catch(()=>{});}catch{}scanner=null;}}
function showAuth(){clearListeners();appView.classList.add('hidden');authView.classList.remove('hidden');}
function showApp(){authView.classList.add('hidden');appView.classList.remove('hidden');}
function nav(items,active){$('sideNav').innerHTML=items.map(i=>`<button class="nav-link ${active===i.id?'active':''}" data-page="${i.id}">${i.label}</button>`).join('');$('sideNav').querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>renderPage(b.dataset.page)));}
function courseOptions(selected=[]){return [...courseCache.values()].filter(c=>c.active!==false).map(c=>`<option value="${esc(c.id)}" ${selected.includes(c.id)?'selected':''}>${esc(c.code||c.id)} — ${esc(c.name||'Untitled course')}</option>`).join('');}
async function loadCourses(){
  courseCache.clear();
  // Firestore rules only allow teachers/students to read courses assigned to them.
  // Fetch those documents individually; an unrestricted collection query is denied.
  if(profile?.role==='admin'){
    const snap=await getDocs(collection(db,'courses'));
    snap.forEach(d=>courseCache.set(d.id,{id:d.id,...d.data()}));
  }else{
    const assigned=ids(profile?.courseIds);
    const results=await Promise.all(assigned.map(id=>getDoc(doc(db,'courses',id))));
    results.forEach(snap=>{if(snap.exists())courseCache.set(snap.id,{id:snap.id,...snap.data()});});
  }
  return [...courseCache.values()];
}
async function loadUsers(){const snap=await getDocs(collection(db,'users'));return snap.docs.map(d=>({uid:d.id,...d.data()}));}
function roleNav(page){
  if(profile.role==='teacher')nav([{id:'teacher',label:'▦ Overview'},{id:'sessions',label:'＋ Attendance session'},{id:'reports',label:'▤ Reports'}],page);
  else if(profile.role==='student')nav([{id:'student',label:'▦ My attendance'},{id:'scan',label:'▣ Scan QR'}],page);
  else nav([{id:'admin',label:'▦ Overview'},{id:'courses',label:'▤ Manage courses'},{id:'people',label:'♙ Manage users'},{id:'adminRecords',label:'▥ Attendance records'}],page);
}

$('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();if(!firebaseConfigured){setMessage('Firebase configuration is missing. Check js/firebase.js.');return;}
  const btn=$('loginButton');btn.disabled=true;btn.textContent='Signing in…';setMessage('');
  try{await signInWithEmailAndPassword(auth,$('email').value.trim(),$('password').value);}
  catch(err){setMessage(friendlyError(err));}
  finally{btn.disabled=false;btn.textContent='Sign in';}
});
$('logoutButton').addEventListener('click',async()=>{clearListeners();await signOut(auth);showAuth();});
function friendlyError(err){const map={'auth/invalid-credential':'Email or password is incorrect.','auth/user-not-found':'No account exists for this email.','auth/too-many-requests':'Too many attempts. Try again later.','auth/network-request-failed':'Network error. Check your internet connection.','permission-denied':'Firestore denied this request. Check the published security rules.'};return map[err.code]||err.message||'Something went wrong.';}

onAuthStateChanged(auth,async user=>{
  if(!user){showAuth();return;}
  try{
    const snap=await getDoc(doc(db,'users',user.uid));
    if(!snap.exists()){await signOut(auth);setMessage('Your account profile is missing. Ask the project administrator to create your users document.');return;}
    profile={uid:user.uid,...snap.data()};currentUser=user;
    if(!['teacher','student','admin'].includes(profile.role)){await signOut(auth);setMessage('This account has an invalid role.');return;}
    $('userName').textContent=profile.name||user.email;$('userRole').textContent=profile.role.toUpperCase();$('avatarInitial').textContent=(profile.name||user.email||'U').charAt(0).toUpperCase();
    await loadCourses().catch(err=>toast('Could not load assigned courses: '+err.message));
    showApp();renderPage(profile.role==='teacher'?'teacher':profile.role==='student'?'student':'admin');
  }catch(err){await signOut(auth).catch(()=>{});showAuth();setMessage('Could not load your profile. Check your connection or ask the administrator to verify your account.');}
});

function renderPage(page){clearListeners();roleNav(page);
  if(page==='teacher')teacherHome();else if(page==='sessions')teacherSessions();else if(page==='reports')teacherReports();
  else if(page==='student')studentHome();else if(page==='scan')studentScan();
  else if(page==='courses')adminCourses();else if(page==='people')adminPeople();else if(page==='adminRecords')adminRecords();else adminHome();
}

// ---------------- TEACHER ----------------
async function teacherHome(){
  shell('Teacher dashboard');const assigned=ids(profile.courseIds);
  content.innerHTML=`<div class="welcome-card"><h2>Welcome back, ${esc(profile.name||'Teacher')}.</h2><p>Start a new attendance session or review the latest classroom activity.</p></div><div class="grid stats-grid" id="teacherStats">${stat('Your courses',assigned.length,'Assigned to your account')}${stat('Active sessions','—','Loading')}${stat('Attendance records','—','Across your courses')}${stat('Sessions today','—','Created today')}</div><section class="panel"><div class="panel-head"><h3>Quick actions</h3></div><div class="inline-actions"><button class="button primary" id="goCreate">＋ Create attendance session</button><button class="button secondary" id="goReports">View reports</button></div></section><section class="panel section-gap"><h3>Your assigned courses</h3><div class="course-chip-list">${assigned.map(id=>`<span class="pill">${esc(courseCache.get(id)?.code||id)}</span>`).join('')||'<span class="muted">No courses assigned yet. Contact your administrator.</span>'}</div></section>`;
  $('goCreate').onclick=()=>renderPage('sessions');$('goReports').onclick=()=>renderPage('reports');
  const q=query(collection(db,'sessions'),where('teacherId','==',currentUser.uid),limit(100));
  activeUnsubscribers.push(onSnapshot(q,async s=>{const docs=newestFirst(s.docs.map(d=>d.data()));let attendanceCount='—';try{const a=await getDocs(query(collection(db,'attendance'),where('courseId','in',assigned.slice(0,10))));attendanceCount=a.size;}catch{}$('teacherStats').innerHTML=stat('Your courses',assigned.length,'Assigned to your account')+stat('Active sessions',docs.filter(x=>x.status==='active').length,'Currently accepting scans')+stat('Attendance records',attendanceCount,'Across assigned courses')+stat('Sessions today',docs.filter(x=>x.createdAt?.toDate?.().toDateString()===new Date().toDateString()).length,'Created today');},e=>toast(e.message)));
}
function teacherSessions(){
  shell('Attendance session','TEACHER TOOLS');const courses=ids(profile.courseIds).map(id=>courseCache.get(id)||{id,name:id});
  content.innerHTML=`<div class="welcome-card"><h2>Start a classroom check-in.</h2><p>Generate a QR code for a course. It rotates every 25 seconds and the session closes automatically after the selected duration.</p></div><div class="qr-layout"><section class="panel"><h3>Create a new session</h3><div class="field"><label for="courseSelect">Course</label><select id="courseSelect">${courses.map(c=>`<option value="${esc(c.id)}">${esc(c.code||c.id)} — ${esc(c.name||'')}</option>`).join('')||'<option value="">No courses assigned</option>'}</select></div><div class="field"><label for="duration">Session duration</label><select id="duration"><option value="10">10 minutes</option><option value="15">15 minutes</option></select></div><button class="button primary" id="createSession" ${courses.length?'':'disabled'}>Generate attendance QR</button><p class="muted tiny">Students must be enrolled in the selected course. Only one active session is displayed on this page.</p><div id="sessionMessage"></div></section><section class="panel"><div class="panel-head"><h3>Live QR code</h3><span class="pill" id="sessionStatus">Not started</span></div><div class="qr-box" id="qrBox"><div class="qr-placeholder">Your attendance QR will appear here.</div></div><div class="timer" id="qrTimer">—</div><p class="muted tiny" id="qrHint">Create a session to begin.</p><button class="button danger full" id="closeSession" disabled>Close session</button></section></div><section class="panel section-gap"><div class="panel-head"><h3>Students checked in</h3><span class="pill green" id="liveCount">0 present</span></div><div id="liveAttendance" class="empty">No active session.</div></section>`;
  $('createSession').onclick=createSession;$('closeSession').onclick=closeSession;
}
async function createSession(){
  const courseId=$('courseSelect').value;if(!courseId){toast('No course is assigned to this teacher.');return;}const btn=$('createSession');btn.disabled=true;btn.textContent='Creating…';
  try{if(activeSessionId)await updateDoc(doc(db,'sessions',activeSessionId),{status:'closed'}).catch(()=>{});const expiresAt=Timestamp.fromDate(new Date(Date.now()+Number($('duration').value)*60000));const token=randomToken();const ref=await addDoc(collection(db,'sessions'),{courseId,teacherId:currentUser.uid,status:'active',token,createdAt:serverTimestamp(),expiresAt});activeSessionId=ref.id;$('sessionStatus').textContent='Active';$('closeSession').disabled=false;$('qrHint').textContent='Ask students to scan this code while it is displayed in class.';startQrRotation(ref.id,token,expiresAt.toDate());listenAttendance(ref.id,courseId);toast('Attendance session created.');}
  catch(err){toast('Could not create session: '+err.message);}finally{btn.disabled=false;btn.textContent='Generate attendance QR';}
}
function drawQr(sessionId,token){const box=$('qrBox');if(!box)return;if(!window.QRCode){box.innerHTML='<div class="warning">QR library did not load. Check your internet connection and refresh.</div>';return;}box.innerHTML='<div id="qrCanvas"></div>';new QRCode($('qrCanvas'),{text:JSON.stringify({sessionId,token}),width:190,height:190,colorDark:'#172033',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});}
function startQrRotation(sessionId,initialToken,expiresAt){if(qrTimer)clearInterval(qrTimer);let token=initialToken,lastRotation=Date.now();const draw=()=>{const remaining=Math.max(0,Math.ceil((expiresAt-Date.now())/1000));$('qrTimer').textContent=remaining?`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')} remaining`:'Session expired';if(!remaining){closeSession();return;}drawQr(sessionId,token);};draw();qrTimer=setInterval(async()=>{const remaining=Math.max(0,Math.ceil((expiresAt-Date.now())/1000));if(!remaining){clearInterval(qrTimer);qrTimer=null;closeSession();return;}if(Date.now()-lastRotation>=25000){token=randomToken();lastRotation=Date.now();try{await updateDoc(doc(db,'sessions',sessionId),{token});drawQr(sessionId,token);}catch(e){toast('QR refresh failed: '+e.message);}}$('qrTimer').textContent=`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')} remaining`;},1000);}
function listenAttendance(sessionId,courseId){const q=query(collection(db,'attendance'),where('sessionId','==',sessionId),where('courseId','==',courseId));activeUnsubscribers.push(onSnapshot(q,s=>{const rows=newestFirst(s.docs.map(d=>d.data()));$('liveCount').textContent=`${rows.length} present`;$('liveAttendance').innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>STUDENT</th><th>STUDENT ID</th><th>TIME</th><th>STATUS</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.studentName)}</td><td>${esc(r.studentCode||'—')}</td><td>${dateLabel(r.createdAt)}</td><td><span class="pill green">Present</span></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">Waiting for students to scan…</div>';},e=>toast('Attendance listener: '+e.message)));}
async function closeSession(){if(!activeSessionId)return;try{await updateDoc(doc(db,'sessions',activeSessionId),{status:'closed'});if(qrTimer)clearInterval(qrTimer);qrTimer=null;if($('sessionStatus'))$('sessionStatus').textContent='Closed';if($('qrTimer'))$('qrTimer').textContent='Session closed';if($('qrBox'))$('qrBox').innerHTML='<div class="qr-placeholder">This session is closed.</div>';if($('closeSession'))$('closeSession').disabled=true;toast('Attendance session closed.');}catch(err){toast('Could not close session: '+err.message);}}
async function teacherReports(){
  shell('Attendance reports','TEACHER TOOLS');const assigned=ids(profile.courseIds);content.innerHTML=`<section class="panel"><div class="panel-head"><h3>Attendance records</h3><button class="button secondary" id="exportCsv">Export CSV</button></div><div id="reportTable" class="loading">Loading attendance records…</div></section>`;
  if(!assigned.length){$('reportTable').innerHTML='<div class="empty">No courses are assigned to your account.</div>';return;}
  try{const q=query(collection(db,'attendance'),where('courseId','in',assigned.slice(0,10)),limit(300));const snap=await getDocs(q);const rows=newestFirst(snap.docs.map(d=>d.data()));$('reportTable').innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>STUDENT</th><th>STUDENT ID</th><th>COURSE</th><th>DATE & TIME</th><th>STATUS</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.studentName)}</td><td>${esc(r.studentCode||'—')}</td><td>${esc(courseCache.get(r.courseId)?.code||r.courseId)}</td><td>${dateLabel(r.createdAt)}</td><td><span class="pill green">Present</span></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No attendance records found.</div>';$('exportCsv').onclick=()=>csvDownload([['Student','Student ID','Course','Date','Status'],...rows.map(r=>[r.studentName,r.studentCode,courseCache.get(r.courseId)?.code||r.courseId,dateLabel(r.createdAt),'Present'])],'teacher-attendance.csv');}
  catch(err){$('reportTable').innerHTML=`<div class="warning">Could not load reports: ${esc(err.message)}. If Firestore requests an index, follow the link in the browser console.</div>`;}
}

// ---------------- STUDENT ----------------
async function studentHome(){
  shell('My attendance');content.innerHTML=`<div class="welcome-card"><h2>Hello, ${esc(profile.name||'Student')}.</h2><p>Check in to your current class or review your attendance history.</p></div><div class="grid stats-grid" id="studentStats">${stat('Enrolled courses',ids(profile.courseIds).length,'Assigned courses')}${stat('Present','—','Recorded check-ins')}${stat('Attendance','—','Recorded check-ins only')}${stat('Status','—','Attendance overview')}</div><section class="panel"><div class="panel-head"><h3>My recent attendance</h3><button class="button secondary" id="studentScan">Scan QR</button></div><div id="studentRecords" class="loading">Loading your records…</div></section>`;$('studentScan').onclick=()=>renderPage('scan');
  try{const q=query(collection(db,'attendance'),where('studentId','==',currentUser.uid),limit(100));const snap=await getDocs(q);const rows=newestFirst(snap.docs.map(d=>d.data()));const totalClasses=Number(profile.totalClasses||rows.length);const pct=totalClasses?Math.round(rows.length/totalClasses*100):0;$('studentStats').innerHTML=stat('Enrolled courses',ids(profile.courseIds).length,'Assigned courses')+stat('Present',rows.length,'Recorded check-ins')+stat('Attendance',totalClasses?`${Math.min(100,pct)}%`:'—','Only accurate if totalClasses is maintained')+stat('Status',pct>=75?'On track':'Needs attention','75% reference threshold');$('studentRecords').innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>COURSE</th><th>DATE & TIME</th><th>STATUS</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(courseCache.get(r.courseId)?.code||r.courseId)}</td><td>${dateLabel(r.createdAt)}</td><td><span class="pill green">Present</span></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No attendance recorded yet.</div>';}
  catch(err){$('studentRecords').innerHTML=`<div class="warning">Could not load attendance: ${esc(err.message)}</div>`;}
}
function studentScan(){shell('Scan classroom QR','STUDENT CHECK-IN');content.innerHTML=`<div class="two-col grid"><section class="panel"><h3>Scan attendance QR</h3><p class="muted tiny">Allow camera access and point your camera at the QR code displayed by your teacher.</p><div id="reader" class="scan-region"></div><div class="inline-actions"><button class="button primary" id="startScan">Start camera</button><button class="button secondary" id="stopScan" disabled>Stop camera</button></div><div id="scanMessage" class="section-gap"></div></section><section class="panel"><h3>Before you scan</h3><div class="warning">You must be signed in with your own student account and enrolled in the course. QR codes rotate regularly and expire when the teacher closes the session.</div><div class="section-gap"><strong class="small-text">Check-in steps</strong><ol class="muted tiny" style="line-height:2"><li>Be physically present in the classroom.</li><li>Start the camera.</li><li>Scan the teacher's current QR code.</li><li>Wait for the confirmation message.</li></ol></div></section></div>`;$('startScan').onclick=startScanner;$('stopScan').onclick=stopScanner;}
async function loadQrScannerLibrary(){
  if(window.Html5Qrcode) return window.Html5Qrcode;
  if(!window.__classPulseQrLibraryPromise){
    window.__classPulseQrLibraryPromise=(async()=>{
      // Try more than one CDN. Some mobile networks or browser filters block unpkg.
      const sources=[
        'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/minified/html5-qrcode.min.js',
        'https://unpkg.com/html5-qrcode@2.3.8/minified/html5-qrcode.min.js'
      ];
      let lastError=null;
      for(const src of sources){
        try{
          await new Promise((resolve,reject)=>{
            const script=document.createElement('script');
            script.src=src;
            script.async=true;
            script.onload=()=>window.Html5Qrcode?resolve():reject(new Error('Scanner library was downloaded but did not initialize.'));
            script.onerror=()=>reject(new Error('Could not load '+new URL(src).hostname));
            document.head.appendChild(script);
          });
          if(window.Html5Qrcode) return window.Html5Qrcode;
        }catch(err){lastError=err;}
      }
      throw new Error('Could not load the QR scanner from either CDN. Check your internet connection or try another network. '+(lastError?.message||''));
    })();
  }
  return window.__classPulseQrLibraryPromise;
}
async function startScanner(){
  if(!window.isSecureContext&&location.hostname!=='localhost'){
    $('scanMessage').innerHTML='<div class="warning">Camera access requires HTTPS or localhost. Open the hosted HTTPS site or test on your laptop using localhost.</div>';
    return;
  }
  try{
    if(scanner) return;
    scannerBusy=false;
    $('scanMessage').innerHTML='';
    const Html5Qrcode=await loadQrScannerLibrary();
    scanner=new Html5Qrcode('reader');
    await scanner.start(
      {facingMode:'environment'},
      {fps:10,qrbox:{width:230,height:230}},
      async decoded=>{
        // html5-qrcode can invoke the success callback more than once before stop() completes.
        // Lock immediately so only one Firestore write is attempted for a scan.
        if(scannerBusy) return;
        scannerBusy=true;
        $('scanMessage').innerHTML='<div class="notice-card">QR detected. Verifying attendance…</div>';
        await stopScanner();
        await handleQr(decoded);
      },
      ()=>{}
    );
    $('startScan').disabled=true;
    $('stopScan').disabled=false;
  }catch(err){
    $('scanMessage').innerHTML=`<div class="warning">Could not start camera: ${esc(err.message||err)}. Check camera permission and try again.</div>`;
    if(scanner){try{if(scanner.isScanning)await scanner.stop();await scanner.clear();}catch{}}
    scanner=null;
    scannerBusy=false;
    if($('startScan'))$('startScan').disabled=false;
    if($('stopScan'))$('stopScan').disabled=true;
  }
}
async function stopScanner(){
  const activeScanner=scanner;
  scanner=null;
  if(activeScanner){try{if(activeScanner.isScanning)await activeScanner.stop();await activeScanner.clear();}catch{}}
  if($('startScan'))$('startScan').disabled=false;
  if($('stopScan'))$('stopScan').disabled=true;
}
async function handleQr(raw){
  try{
    const payload=JSON.parse(raw);
    if(!payload.sessionId||!payload.token)throw new Error('This QR code is not a ClassPulse attendance code.');
    const sessionSnap=await getDoc(doc(db,'sessions',payload.sessionId));
    if(!sessionSnap.exists())throw new Error('Attendance session not found.');
    const session=sessionSnap.data();
    if(session.status!=='active')throw new Error('This attendance session is closed.');
    if(!session.expiresAt?.toDate||session.expiresAt.toDate()<=new Date())throw new Error('This attendance session has expired.');
    if(session.token!==payload.token)throw new Error('This QR code has expired. Scan the latest code.');
    if(!ids(profile.courseIds).includes(session.courseId))throw new Error('You are not enrolled in this course.');
    const attendanceId=`${payload.sessionId}_${currentUser.uid}`;
    const ref=doc(db,'attendance',attendanceId);
    if((await getDoc(ref)).exists()){
      $('scanMessage').innerHTML='<div class="warning">Your attendance has already been marked for this session. No duplicate record was created.</div>';
      toast('Attendance was already recorded.');
      return;
    }
    await setDoc(ref,{
      sessionId:payload.sessionId,
      studentId:currentUser.uid,
      studentName:profile.name||currentUser.email,
      studentCode:profile.studentCode||'',
      courseId:session.courseId,
      token:payload.token,
      createdAt:serverTimestamp(),
      status:'present'
    });
    $('scanMessage').innerHTML='<div class="success-box">✓ Attendance successfully recorded! Your teacher can now see your check-in.</div><div class="section-gap"><button class="button secondary" id="returnDashboard">Return to my attendance</button></div>';
    $('returnDashboard').onclick=()=>renderPage('student');
    toast('Attendance marked successfully!');
  }catch(err){
    // If a previous scan already created the document, report the successful state
    // rather than showing a misleading permissions error from a duplicate write.
    if(err.code==='permission-denied'&&currentUser){
      try{
        const payload=JSON.parse(raw);
        if(payload.sessionId){
          const existing=await getDoc(doc(db,'attendance',`${payload.sessionId}_${currentUser.uid}`));
          if(existing.exists()){
            $('scanMessage').innerHTML='<div class="success-box">✓ Your attendance is already recorded for this session. No duplicate record was created.</div><div class="section-gap"><button class="button secondary" id="returnDashboard">Return to my attendance</button></div>';
            $('returnDashboard').onclick=()=>renderPage('student');
            toast('Attendance already recorded.');
            return;
          }
        }
      }catch{}
    }
    const message=err.code==='permission-denied'
      ?'Firebase denied this attendance write. Check the published Firestore rules and the student course assignment.'
      :(err.message||'Could not record attendance.');
    $('scanMessage').innerHTML=`<div class="warning">${esc(message)}</div>`;
  }
}

// ---------------- ADMIN ----------------
async function adminHome(){
  shell('Admin overview','ADMINISTRATION');content.innerHTML=`<div class="welcome-card"><h2>Project administration</h2><p>Manage courses, user profiles and attendance activity from one place.</p></div><div class="grid stats-grid" id="adminStats">${stat('Users','—','Teachers and students')}${stat('Courses','—','Active courses')}${stat('Sessions','—','Attendance sessions')}${stat('Check-ins','—','Recorded attendance')}</div><div class="admin-shortcuts"><button class="shortcut-card" id="shortcutCourses"><span class="shortcut-icon">▤</span><strong>Manage courses</strong><small>Create courses and view assignments</small></button><button class="shortcut-card" id="shortcutPeople"><span class="shortcut-icon">♙</span><strong>Manage users</strong><small>Add profiles and assign courses</small></button><button class="shortcut-card" id="shortcutRecords"><span class="shortcut-icon">▥</span><strong>Attendance records</strong><small>Review and export check-ins</small></button></div><section class="panel section-gap"><div class="panel-head"><h3>Account provisioning guide</h3><span class="pill">Free Firebase plan</span></div><p class="muted tiny">Create each person's email/password login in Firebase Authentication first. Then use Manage users here to add their profile and course assignments. ClassPulse does not create passwords or expose admin credentials.</p><div class="notice-card"><strong>Profile fields</strong><br><code>name</code>, <code>email</code>, <code>role</code>, <code>courseIds</code>. Student profiles also need <code>studentCode</code>.</div></section>`;
  $('shortcutCourses').onclick=()=>renderPage('courses');$('shortcutPeople').onclick=()=>renderPage('people');$('shortcutRecords').onclick=()=>renderPage('adminRecords');
  try{const [u,c,s,a]=await Promise.all([getDocs(collection(db,'users')),getDocs(collection(db,'courses')),getDocs(collection(db,'sessions')),getDocs(collection(db,'attendance'))]);$('adminStats').innerHTML=stat('Users',u.size,'All provisioned profiles')+stat('Courses',c.size,'Course catalogue')+stat('Sessions',s.size,'All attendance sessions')+stat('Check-ins',a.size,'Recorded attendance');}catch(err){toast('Could not load overview statistics: '+err.message);}
}
async function adminCourses(){
  shell('Manage courses','ADMINISTRATION');content.innerHTML=`<div class="page-intro"><div><h2>Course catalogue</h2><p>Create course records and connect them to teacher and student profiles.</p></div><span class="pill">Admin only</span></div><div class="two-col grid admin-form-grid"><section class="panel"><h3>Create a course</h3><form id="courseForm" class="stack compact-stack"><label>Course code<input id="courseCode" placeholder="AICT-101" maxlength="24" required /></label><label>Course name<input id="courseName" placeholder="Introduction to ICT" maxlength="80" required /></label><label>Assign teacher (optional)<select id="courseTeacher"><option value="">No teacher assigned yet</option></select></label><button class="button primary" id="saveCourse" type="submit">Create course</button></form><p class="muted tiny">Course code becomes the Firestore document ID. Use letters, numbers, hyphens or underscores.</p></section><section class="panel"><h3>How course assignment works</h3><ol class="help-list"><li>Create a course here.</li><li>Open Manage users.</li><li>Assign the course to its teacher and enrolled students.</li><li>Teachers can then create QR attendance sessions for assigned courses.</li></ol></section></div><section class="panel section-gap"><div class="panel-head"><h3>All courses</h3><button class="button secondary" id="refreshCourses">Refresh</button></div><div id="courseTable" class="loading">Loading courses…</div></section>`;
  const users=await loadUsers().catch(()=>[]);const teachers=users.filter(u=>u.role==='teacher');$('courseTeacher').innerHTML='<option value="">No teacher assigned yet</option>'+teachers.map(t=>`<option value="${esc(t.uid)}">${esc(t.name||t.email||t.uid)}</option>`).join('');
  $('courseForm').onsubmit=createCourse;$('refreshCourses').onclick=()=>adminCourses();await renderCourseTable(users);
}
async function createCourse(e){e.preventDefault();const code=$('courseCode').value.trim().toUpperCase();const name=$('courseName').value.trim();const teacherId=$('courseTeacher').value;if(!/^[A-Z0-9_-]{2,24}$/.test(code)){toast('Use 2–24 letters, numbers, hyphens or underscores for the course code.');return;}const btn=$('saveCourse');btn.disabled=true;btn.textContent='Saving…';
  try{const ref=doc(db,'courses',code);if((await getDoc(ref)).exists()){toast('A course with this code already exists.');return;}await setDoc(ref,{code,name,teacherId:teacherId||'',active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});if(teacherId){const uref=doc(db,'users',teacherId);const us=await getDoc(uref);if(us.exists()){const p=us.data();await updateDoc(uref,{courseIds:[...new Set([...ids(p.courseIds),code])],updatedAt:serverTimestamp()});}}
    $('courseForm').reset();toast('Course created successfully.');await loadCourses();await adminCourses();
  }catch(err){toast('Could not create course: '+err.message);}finally{btn.disabled=false;btn.textContent='Create course';}
}
async function renderCourseTable(users){const courses=await loadCourses();const map=new Map(users.map(u=>[u.uid,u]));$('courseTable').innerHTML=courses.length?`<div class="table-wrap"><table><thead><tr><th>COURSE CODE</th><th>COURSE NAME</th><th>TEACHER</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>${courses.map(c=>`<tr><td><strong>${esc(c.code||c.id)}</strong></td><td>${esc(c.name||'—')}</td><td>${esc(map.get(c.teacherId)?.name||'Not assigned')}</td><td><span class="pill ${c.active===false?'red':'green'}">${c.active===false?'Inactive':'Active'}</span></td><td><button class="button small-button ${c.active===false?'secondary':'danger'}" data-toggle-course="${esc(c.id)}" data-active="${c.active===false?'false':'true'}">${c.active===false?'Activate':'Deactivate'}</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No courses yet. Create your first course above.</div>';
  $('courseTable').querySelectorAll('[data-toggle-course]').forEach(b=>b.onclick=async()=>{try{await updateDoc(doc(db,'courses',b.dataset.toggleCourse),{active:b.dataset.active==='false',updatedAt:serverTimestamp()});toast('Course status updated.');await renderCourseTable(users);}catch(e){toast(e.message);}});
}
async function adminPeople(){
  shell('Manage users','ADMINISTRATION');content.innerHTML=`<div class="page-intro"><div><h2>User profiles</h2><p>Link an existing Firebase Authentication account to a ClassPulse role.</p></div><span class="pill">No password handling here</span></div><div class="two-col grid admin-form-grid"><section class="panel"><h3 id="userFormTitle">Add a user profile</h3><form id="userForm" class="stack compact-stack"><label>Firebase Authentication UID<input id="profileUid" placeholder="Paste the user's exact Firebase UID" required /></label><label>Full name<input id="profileName" placeholder="Student or teacher name" maxlength="80" required /></label><label>Email address<input id="profileEmail" type="email" placeholder="user@university.edu" required /></label><label>Role<select id="profileRole"><option value="student">Student</option><option value="teacher">Teacher</option><option value="admin">Admin</option></select></label><label id="studentCodeWrap">Student ID / registration code<input id="studentCode" placeholder="e.g. BSCS-2026-014" maxlength="32" /></label><label>Assigned courses<select id="profileCourses" multiple size="6" aria-describedby="courseHelp"></select></label><small class="muted tiny" id="courseHelp">Hold Ctrl (Windows) or Cmd (Mac) to select multiple courses.</small><div class="inline-actions"><button class="button primary" id="saveProfile" type="submit">Save profile</button><button class="button secondary" id="clearProfileForm" type="button">Clear</button></div></form><div class="notice-card section-gap"><strong>Important:</strong> First create the email/password account in Firebase Authentication → Users. Then paste its UID here. This form only creates the Firestore profile.</div></section><section class="panel"><div class="panel-head"><h3>Existing profiles</h3><button class="button secondary" id="refreshUsers">Refresh</button></div><div id="usersTable" class="loading">Loading user profiles…</div></section></div>`;
  await populateCourseSelect();$('profileRole').onchange=()=>toggleStudentCode();$('userForm').onsubmit=saveUserProfile;$('clearProfileForm').onclick=clearUserForm;$('refreshUsers').onclick=loadUsersTable;toggleStudentCode();await loadUsersTable();
}
async function populateCourseSelect(selected=[]){await loadCourses();$('profileCourses').innerHTML=[...courseCache.values()].filter(c=>c.active!==false).map(c=>`<option value="${esc(c.id)}" ${selected.includes(c.id)?'selected':''}>${esc(c.code||c.id)} — ${esc(c.name||'')}</option>`).join('')||'<option disabled>No active courses yet</option>';}
function toggleStudentCode(){$('studentCodeWrap').classList.toggle('hidden',$('profileRole').value!=='student');}
function selectedCourses(){return [...$('profileCourses').selectedOptions].map(o=>o.value);}
async function saveUserProfile(e){e.preventDefault();const uid=$('profileUid').value.trim(),name=$('profileName').value.trim(),email=$('profileEmail').value.trim(),role=$('profileRole').value,courseIds=selectedCourses(),studentCode=$('studentCode').value.trim();if(!uid||!name||!email){toast('UID, name and email are required.');return;}if(role==='student'&&!studentCode){toast('Please enter a student ID for student profiles.');return;}const btn=$('saveProfile');btn.disabled=true;btn.textContent='Saving…';
  try{const ref=doc(db,'users',uid);const existing=await getDoc(ref);const oldProfile=existing.exists()?existing.data():null;const data={name,email,role,courseIds,studentCode:role==='student'?studentCode:'',updatedAt:serverTimestamp()};if(!existing.exists())data.createdAt=serverTimestamp();await setDoc(ref,data,{merge:true});await syncTeacherCourseLinks(uid,oldProfile,role,courseIds);toast(existing.exists()?'User profile updated.':'User profile created.');clearUserForm();await loadUsersTable();}
  catch(err){toast('Could not save profile: '+err.message);}finally{btn.disabled=false;btn.textContent='Save profile';}
}

async function syncTeacherCourseLinks(uid,oldProfile,newRole,newCourseIds){
  const allCourses=await loadCourses();
  const oldTeacherCourses=oldProfile?.role==='teacher'?ids(oldProfile.courseIds):[];
  const newTeacherCourses=newRole==='teacher'?newCourseIds:[];
  for(const courseId of oldTeacherCourses){
    if(!newTeacherCourses.includes(courseId)){
      const c=courseCache.get(courseId);
      if(c?.teacherId===uid)await updateDoc(doc(db,'courses',courseId),{teacherId:'',updatedAt:serverTimestamp()});
    }
  }
  for(const courseId of newTeacherCourses){
    if(courseCache.has(courseId))await updateDoc(doc(db,'courses',courseId),{teacherId:uid,updatedAt:serverTimestamp()});
  }
}

function clearUserForm(){$('userForm').reset();$('profileRole').value='student';$('profileCourses').selectedIndex=-1;$('userFormTitle').textContent='Add a user profile';$('profileUid').readOnly=false;toggleStudentCode();}
async function loadUsersTable(){try{const users=await loadUsers();$('usersTable').innerHTML=users.length?`<div class="table-wrap"><table><thead><tr><th>NAME / EMAIL</th><th>ROLE</th><th>COURSES</th><th>ACTION</th></tr></thead><tbody>${users.map(u=>`<tr><td><strong>${esc(u.name||'Unnamed')}</strong><small class="table-sub">${esc(u.email||u.uid)}</small></td><td><span class="pill ${u.role==='admin'?'':'green'}">${esc(u.role||'unknown')}</span></td><td>${ids(u.courseIds).length}</td><td><button class="button small-button secondary" data-edit-user="${esc(u.uid)}">Edit</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No user profiles found.</div>';
  $('usersTable').querySelectorAll('[data-edit-user]').forEach(b=>b.onclick=()=>editUser(users.find(u=>u.uid===b.dataset.editUser)));}
  catch(err){$('usersTable').innerHTML=`<div class="warning">Could not load users: ${esc(err.message)}</div>`;}}
async function editUser(u){if(!u)return;$('profileUid').value=u.uid;$('profileUid').readOnly=true;$('profileName').value=u.name||'';$('profileEmail').value=u.email||'';$('profileRole').value=u.role||'student';$('studentCode').value=u.studentCode||'';$('userFormTitle').textContent='Edit user profile';toggleStudentCode();await populateCourseSelect(ids(u.courseIds));$('userForm').scrollIntoView({behavior:'smooth',block:'start'});}
async function adminRecords(){
  shell('Attendance records','ADMINISTRATION');content.innerHTML=`<section class="panel"><div class="panel-head"><div><h3>All recorded check-ins</h3><p class="muted tiny">Attendance entries submitted by student accounts.</p></div><button class="button secondary" id="exportAdminCsv">Export CSV</button></div><div id="adminAttendanceTable" class="loading">Loading records…</div></section>`;
  try{const snap=await getDocs(query(collection(db,'attendance'),orderBy('createdAt','desc'),limit(500)));const rows=snap.docs.map(d=>({id:d.id,...d.data()}));$('adminAttendanceTable').innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>STUDENT</th><th>STUDENT ID</th><th>COURSE</th><th>SESSION</th><th>DATE & TIME</th><th>STATUS</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.studentName||'—')}</td><td>${esc(r.studentCode||'—')}</td><td>${esc(courseCache.get(r.courseId)?.code||r.courseId||'—')}</td><td>${esc(r.sessionId||'—')}</td><td>${dateLabel(r.createdAt)}</td><td><span class="pill green">${esc(r.status||'present')}</span></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No attendance records yet.</div>';$('exportAdminCsv').onclick=()=>csvDownload([['Student','Student ID','Course','Session ID','Date & Time','Status'],...rows.map(r=>[r.studentName,r.studentCode,courseCache.get(r.courseId)?.code||r.courseId,r.sessionId,dateLabel(r.createdAt),r.status||'present'])],'classpulse-all-attendance.csv');}
  catch(err){$('adminAttendanceTable').innerHTML=`<div class="warning">Could not load attendance records: ${esc(err.message)}</div>`;}
}
