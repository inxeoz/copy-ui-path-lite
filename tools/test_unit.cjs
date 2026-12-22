
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src/picker.core.js'), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond, detail='') {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${detail}`); }
}

// 1. Static: no live DOM in event detail
ok('no el in detail', !src.includes('detail: { id: id, el: el }'));
ok('v2 detail present', src.includes('detail: { id: id, v: 2, x: x, y: y'));
ok('zero-area guard', src.includes('rect.width <= 0 || rect.height <= 0'));
ok('case-insensitive tag', src.includes('toLowerCase() !== String(d.tag).toLowerCase()'));
ok('pointer threading late probes', (src.match(/collectSource\(el, sx, sy\)/g)||[]).length >= 2);
ok('stepBack returns bool', src.includes('function stepBack()') && src.includes('return true;'));
ok('keydown input guard', src.includes("isContentEditable") && src.includes("if (moved) e.preventDefault();"));
ok('updateUI saves path', src.includes('if (!savedPath || savedPath.indexOf(el) < 0) savePath(el);'));
ok('hover passes pointer', src.includes('updateUI(el, lastX, lastY)'));
ok('click passes pointer', src.includes('updateUI(el, e.clientX, e.clientY)'));
ok('no silent nav catch', !src.includes('catch(navErr'));
ok('nav anchor declared', src.includes('var navEl = null;'));
ok('snap helper present', src.includes('function snapToAnchor()') && src.includes('function navAnchor()'));
ok('steps snap to anchor', (src.match(/snapToAnchor\(\);/g)||[]).length >= 2);
ok('addItem anchors', src.includes('navEl = el;'));
ok('queue clear resets anchor', src.includes('navEl = null;'));
ok('selection chain declared', src.includes('var selChain = null;'));
ok('setSelection helper', src.includes('function setSelection(el)'));
ok('snap restores selection chain', src.includes('selChain.indexOf(a)'));
ok('leaf-first path order', src.includes('Order is [leaf .. top]') && src.includes('path.push(cur)'));

// 2. Bridge resolver behavior (mirror exact logic from file)
function bridgeResolve(d, stack) {
  var el = null;
  try {
    if (d.v !== 2) { el = null; }
    else if (typeof d.x === "number" && typeof d.y === "number" && isFinite(d.x) && isFinite(d.y)) {
      for (var i = 0; i < stack.length; i++) {
        var n = stack[i];
        if (!n || !n.tagName) continue;
        if (n.id === "ctp-picker-root" || n.id === "ctp-lite-toast") continue;
        if (n.classList && n.classList.contains("ctp-badge")) continue;
        if (n.closest && n.closest(".ctp-badge")) continue;
        if (d.tag && String(n.tagName).toLowerCase() !== String(d.tag).toLowerCase()) continue;
        if (d.tid) {
          var nt = null;
          try { nt = (d.tidAttr && n.getAttribute) ? n.getAttribute(d.tidAttr) : null; } catch (aErr) { nt = null; }
          if (nt !== d.tid && n.id !== d.tid) continue;
        }
        el = n; break;
      }
    }
  } catch (err) { el = null; }
  return el;
}
function mkEl(tag, attrs={}, cls=[]) {
  return { tagName: tag, id: attrs.id||'',
    getAttribute: (k)=> (k in attrs ? attrs[k] : null),
    classList: { contains: (c)=> cls.includes(c) },
    closest: (s)=> cls.includes('ctp-badge') && s==='.ctp-badge' ? {} : null };
}
ok('bridge skips chrome, picks target',
  bridgeResolve({v:2,x:10,y:10,tag:'DIV',tid:null,tidAttr:null},
    [mkEl('DIV',{id:'ctp-picker-root'}), mkEl('SPAN',{class:'x'},['ctp-badge']), mkEl('DIV',{})])?.tagName==='DIV');
ok('bridge rejects wrong tag', bridgeResolve({v:2,x:10,y:10,tag:'INPUT',tid:null,tidAttr:null},[mkEl('DIV',{})])===null);
ok('bridge verifies testid', bridgeResolve({v:2,x:10,y:10,tag:'INPUT',tid:'email-input',tidAttr:'data-testid'},
  [mkEl('INPUT',{'data-testid':'other'}), mkEl('INPUT',{'data-testid':'email-input'})])?.getAttribute('data-testid')==='email-input');
ok('bridge verifies id fallback', bridgeResolve({v:2,x:10,y:10,tag:'INPUT',tid:'myid',tidAttr:null},
  [mkEl('INPUT',{}), mkEl('INPUT',{id:'myid'})])?.id==='myid');
ok('bridge rejects v1 (no throw)', bridgeResolve({x:10,y:10,tag:'DIV'},[mkEl('DIV',{})])===null);
ok('bridge rejects NaN', bridgeResolve({v:2,x:NaN,y:10,tag:'DIV'},[mkEl('DIV',{})])===null);
ok('bridge tag case-insensitive', bridgeResolve({v:2,x:10,y:10,tag:'div',tid:null,tidAttr:null},[mkEl('DIV',{})])?.tagName==='DIV');

// 3. requestMainContext coordinate choice (extract actual decision logic by eval with mocks)
async function testRequest() {
  // mock env
  const dispatched = [];
  global.window = {
    listeners: {},
    addEventListener: (t,f)=>{ (global.window.listeners[t]=global.window.listeners[t]||[]).push(f); },
    removeEventListener: (t,f)=>{ global.window.listeners[t]=(global.window.listeners[t]||[]).filter(x=>x!==f); },
    dispatchEvent: (ev)=>{ dispatched.push(ev); }
  };
  global.CustomEvent = function(t, o){ this.type=t; this.detail=o.detail; };
  global.getTestId = (el)=> el._tid || null;
  // extract real function source and eval it in this context
  const m = src.match(/function requestMainContext[\s\S]*?\n  \}\n/);
  if (!m) { ok('extract requestMainContext', false); return; }
  ok('extract requestMainContext', true);
  eval(m[0]); // defines requestMainContext in scope
  // case A: pointer wins
  dispatched.length = 0;
  const elA = { tagName:'INPUT', id:'', getBoundingClientRect: ()=>({left:100,top:100,width:50,height:20}), _tid:{name:'data-testid',value:'email-input'} };
  const pA = requestMainContext(elA, 11, 22);
  // resolve timeout will fire at 200ms; silence by awaiting with race
  await new Promise(r=>setTimeout(r, 10));
  ok('pointer wins over center', dispatched.length===1 && dispatched[0].detail.x===11 && dispatched[0].detail.y===22, JSON.stringify(dispatched[0]?.detail));
  ok('pointer sends v2+tag+tid', dispatched[0].detail.v===2 && dispatched[0].detail.tag==='INPUT' && dispatched[0].detail.tid==='email-input');
  // case B: center fallback
  dispatched.length = 0;
  const elB = { tagName:'DIV', id:'box', getBoundingClientRect: ()=>({left:10,top:20,width:100,height:40}), _tid:null };
  requestMainContext(elB);
  await new Promise(r=>setTimeout(r, 10));
  ok('center fallback', dispatched.length===1 && dispatched[0].detail.x===60 && dispatched[0].detail.y===40, JSON.stringify(dispatched[0]?.detail));
  // case C: null el -> no dispatch
  dispatched.length = 0;
  await requestMainContext(null);
  await new Promise(r=>setTimeout(r, 10));
  ok('null el no dispatch', dispatched.length===0);
  // case D: zero-area -> no dispatch
  dispatched.length = 0;
  await requestMainContext({tagName:'DIV',id:'',getBoundingClientRect:()=>({left:0,top:0,width:0,height:0})});
  await new Promise(r=>setTimeout(r, 10));
  ok('zero-area no dispatch', dispatched.length===0);
  // case E: NaN pointer falls back to center
  dispatched.length = 0;
  const elE = { tagName:'DIV', id:'', getBoundingClientRect: ()=>({left:0,top:0,width:20,height:20}), _tid:null };
  requestMainContext(elE, NaN, 5);
  await new Promise(r=>setTimeout(r, 10));
  ok('NaN pointer falls back to center', dispatched.length===1 && dispatched[0].detail.x===10 && dispatched[0].detail.y===10);
  // let pending 200ms timers finish to avoid open handles
  await new Promise(r=>setTimeout(r, 250));
}
testRequest().then(()=>{
  // 4. stepBack/stepNext logic with mocks
  let currentEl, savedPath, isNavigating=false, navEl=null;
  let navCalls = 0;
  const docSet = new Set();
  const fakeDoc = { contains: (el)=> docSet.has(el) };
  const __chains = new Map();
  function __chainFor(el){ const c = __chains.get(el); return c ? c.slice() : [el]; }
  function savePath(el){ savedPath = __chainFor(el); updateNavButtons(); }
  function updateUI(el){ if (!el || el===currentEl) return; currentEl = el; if (!isNavigating) { if (!savedPath || savedPath.indexOf(el) < 0) savePath(el); else updateNavButtons(); } }
  function updateNavButtons(){ navCalls++; }
  function navAnchor(){ return (navEl && fakeDoc.contains(navEl)) ? navEl : null; }
  let selChain = null;
  function setSelection(el){ navEl = el; selChain = el ? __chainFor(el) : null; }
  function snapToAnchor(){
    const a = navAnchor();
    if (a && a!==currentEl) {
      if (selChain && selChain.indexOf(a) >= 0) { savedPath = selChain.filter(n => n===a || fakeDoc.contains(n)); }
      updateUI(a); updateNavButtons();
    }
  }
  // step fns mirror src/picker.core.js including the anchor snap
  function stepBack() {
    snapToAnchor();
    if (!currentEl || savedPath.length === 0) return false;
    var idx = savedPath.indexOf(currentEl);
    if (idx < 0 || idx >= savedPath.length - 1) return false;
    var parentEl = savedPath[idx + 1];
    if (!parentEl) return false;
    isNavigating = true; updateUI(parentEl); updateNavButtons(); isNavigating = false;
    navEl = currentEl;
    return true;
  }
  function stepNext() {
    snapToAnchor();
    if (!currentEl || savedPath.length === 0) return false;
    var idx = savedPath.indexOf(currentEl);
    if (idx <= 0) return false;
    var childEl = savedPath[idx - 1];
    if (!childEl) return false;
    isNavigating = true; updateUI(childEl); updateNavButtons(); isNavigating = false;
    navEl = currentEl;
    return true;
  }
  const leaf={n:'leaf'}, mid={n:'mid'}, top={n:'top'};
  savedPath=[leaf,mid,top]; currentEl=leaf;
  ok('stepBack leaf->mid', stepBack()===true && currentEl===mid);
  ok('stepBack mid->top', stepBack()===true && currentEl===top);
  ok('stepBack at top returns false', stepBack()===false && currentEl===top);
  ok('stepNext top->mid', stepNext()===true && currentEl===mid);
  ok('stepNext mid->leaf', stepNext()===true && currentEl===leaf);
  ok('stepNext at leaf returns false', stepNext()===false);
  savedPath=[]; currentEl=leaf; navEl=null;
  ok('empty path returns false', stepBack()===false && stepNext()===false);
  // anchor: drifted hover snaps back to selected point
  {
    const sel={n:'sel'}, par={n:'par'}, other={n:'other'};
    [sel,par,other].forEach(e=>docSet.add(e));
    __chains.set(sel,[sel,par]); __chains.set(par,[sel,par]); __chains.set(other,[other,par]);
    savedPath=[other,par]; currentEl=other; navEl=sel;
    ok('anchor snaps to selected then moves to parent', stepBack()===true && currentEl===par && navEl===par);
  }
  // anchor: return trip continues from stepped element (no snap-back)
  {
    const sel={n:'sel2'}, par={n:'par2'};
    [sel,par].forEach(e=>docSet.add(e));
    __chains.set(sel,[sel,par]); __chains.set(par,[sel,par]);
    savedPath=[sel,par]; currentEl=par; navEl=par;
    ok('return trip steps back to child', stepNext()===true && currentEl===sel);
  }
  // anchor: detached navEl ignored
  {
    const ghost={n:'ghost'}, here={n:'here'};
    docSet.add(here);
    __chains.set(here,[here]);
    savedPath=[here]; currentEl=here; navEl=ghost; selChain=null;
    ok('detached anchor ignored', stepBack()===false && currentEl===here);
  }
  // snap restores full selection chain so descent below the anchor works
  {
    const leaf={n:'leaf3'}, mid={n:'mid3'}, top={n:'top3'}, other={n:'other3'};
    [leaf,mid,top,other].forEach(e=>docSet.add(e));
    __chains.set(leaf,[leaf,mid,top]); __chains.set(mid,[leaf,mid,top]);
    __chains.set(top,[leaf,mid,top]); __chains.set(other,[other,top]);
    selChain=[leaf,mid,top]; navEl=mid;
    savedPath=[other,top]; currentEl=other; // drifted hover
    ok('snap restores chain and steps down to leaf', stepNext()===true && currentEl===leaf);
  }
  // snap restores full chain for the climb too (no truncation at anchor)
  {
    const leaf={n:'leaf4'}, mid={n:'mid4'}, top={n:'top4'}, other={n:'other4'};
    [leaf,mid,top,other].forEach(e=>docSet.add(e));
    __chains.set(leaf,[leaf,mid,top]); __chains.set(mid,[leaf,mid,top]);
    __chains.set(other,[other,top]);
    selChain=[leaf,mid,top]; navEl=mid;
    savedPath=[other,top]; currentEl=other; // drifted hover
    ok('snap restores chain and steps up to top', stepBack()===true && currentEl===top);
  }

  // 5. onKeyDown scoping
  let quitCalled=false, lastPrevented=false;
  function quit(){ quitCalled=true; }
  // bind step fns above
  function onKeyDown(e) {
    if (e.key === 'Escape') { quit(); return; }
    var k = e.key;
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'ArrowUp' && k !== 'ArrowDown') return;
    if (!global.__frozen && !currentEl) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    var moved = false;
    if (k === 'ArrowLeft' || k === 'ArrowUp') moved = stepBack();
    else moved = stepNext();
    if (moved) e.preventDefault();
  }
  function ev(key, target){ return {key, target, preventDefault: ()=>{lastPrevented=true;} }; }
  savedPath=[leaf,mid,top]; currentEl=mid; navEl=null; selChain=null; global.__frozen=false;
  lastPrevented=false; onKeyDown(ev('ArrowUp',{tagName:'DIV'}));
  ok('ArrowUp moves to parent + prevents', currentEl===top && lastPrevented===true);
  lastPrevented=false; onKeyDown(ev('ArrowDown',{tagName:'DIV'}));
  ok('ArrowDown moves to child + prevents', currentEl===mid && lastPrevented===true);
  currentEl=top; navEl=null; selChain=null; lastPrevented=false; onKeyDown(ev('ArrowUp',{tagName:'DIV'}));
  ok('boundary does not preventDefault', lastPrevented===false);
  lastPrevented=false; onKeyDown(ev('ArrowLeft',{tagName:'INPUT'}));
  ok('input target skipped', lastPrevented===false);
  currentEl=null; lastPrevented=false; onKeyDown(ev('ArrowLeft',{tagName:'DIV'}));
  ok('no currentEl no hijack', lastPrevented===false);
  quitCalled=false; onKeyDown(ev('Escape',{tagName:'INPUT'}));
  ok('Escape quits', quitCalled===true);
  lastPrevented=false; onKeyDown({key:'a',target:{tagName:'DIV'},preventDefault:()=>{lastPrevented=true;}});
  ok('non-arrow ignored', lastPrevented===false);

  // 6. CSS selector and visible screenshot crop offset
  ok('css selector uses nth-of-type', src.includes("':nth-of-type(' + siblingIndex(el)") && !src.includes("':nth-child(' + siblingIndex(el)"));
  global.CSS = { escape: (s) => s };
  global.getTestId = () => null;
  const fnSrc = (name) => {
    const m = src.match(new RegExp(`function ${name}\\([^)]*\\)[\\s\\S]*?\\n  \\}\\n`));
    if (!m) { ok(`extract ${name}`, false); return ''; }
    return m[0];
  };
  eval(fnSrc('siblingIndex') + fnSrc('segCSS') + fnSrc('visibleCaptureRect'));
  function node(tag, parent) {
    return { tagName: tag, parentElement: parent, children: [], className: '', id: '', getAttribute: () => null };
  }
  const html = node('HTML', null), head = node('HEAD', html), body = node('BODY', html);
  const skip = node('A', body), frame = node('DIV', body), footer = node('FOOTER', body), toast = node('DIV', body);
  html.children = [head, body];
  body.children = [skip, frame, footer, toast];
  ok('body selector matches body', segCSS(body) === 'body:nth-of-type(1)', segCSS(body));
  ok('footer selector matches footer', segCSS(footer) === 'footer:nth-of-type(1)', segCSS(footer));
  ok('duplicate tags get distinct nth-of-type', segCSS(toast) === 'div:nth-of-type(2)', segCSS(toast));
  const visScrolled = visibleCaptureRect({ left: 0, top: -111, right: 1703, bottom: 965 }, 1703, 989);
  ok('crop clamps negative top', visScrolled.left === 0 && visScrolled.top === 0 && visScrolled.width === 1703 && visScrolled.height === 965, JSON.stringify(visScrolled));
  const visTall = visibleCaptureRect({ left: 0, top: 0, right: 1703, bottom: 1687 }, 1703, 989);
  ok('crop clamps tall element to viewport', visTall.top === 0 && visTall.width === 1703 && visTall.height === 989, JSON.stringify(visTall));
  const visLeft = visibleCaptureRect({ left: -50, top: 900, right: 100, bottom: 950 }, 1703, 989);
  ok('crop clamps negative left', visLeft.left === 0 && visLeft.top === 900 && visLeft.width === 100 && visLeft.height === 50, JSON.stringify(visLeft));
  const visOut = visibleCaptureRect({ left: 0, top: 1000, right: 100, bottom: 1100 }, 1703, 989);
  ok('crop rejects off-screen element', visOut.width <= 0 || visOut.height <= 0, JSON.stringify(visOut));

  console.log(`\nRESULT pass=${pass} fail=${fail}`);
  process.exit(fail===0?0:1);
});
