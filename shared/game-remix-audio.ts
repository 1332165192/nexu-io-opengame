/**
 * Universal zero-reload WebAudio & BGM remix runtime injected into quick-remix game HTML.
 *
 * - Runs after `buildGameAudioBridgeScript` / `buildAudioGuardScript` so all morphed SFX and
 *   BGM loops stay upstream of Studio's master mute/volume GainNode and HTMLMediaElement guard.
 * - Transparent pass-through when `soundId === 'original'` and no custom `bgm` is configured.
 * - Never creates or resumes an AudioContext before the first user gesture, and reuses the game's
 *   own AudioContext whenever present to satisfy playtest audio-health constraints.
 * - Works both live inside Studio (`postMessage({ type: 'og-audio', soundId, bgm, bgmEnabled })`)
 *   and standalone in shared links / exported ZIPs (via `defaultConfig` embedded at serve/bundle time).
 */

import {
  ORIGINAL_SOUND_ID,
  normalizeSoundId,
  serializedAudioPackRecipes,
  type BuiltInSoundPackId,
} from './game-audio-packs.ts';

export type RemixAudioRuntimeConfig = {
  soundId: BuiltInSoundPackId;
  /** Game-relative audio file path (e.g. `remix-assets/bgm-abc.mp3`) or `data:audio/...` URL. */
  bgm?: string;
  /** Whether the preset pack's ambient synth BGM loop plays (default true when soundId != 'original'). */
  bgmEnabled?: boolean;
};

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Builds the inline `<script data-om-remix-audio="1">` tag.
 * When `defaultConfig` is passed and `?omRemixHost=1` is NOT in the URL (standalone / share / export),
 * the config activates automatically on first user gesture. When `?omRemixHost=1` is present, Studio
 * controls audio live via `og-audio` postMessages.
 */
export function buildRemixAudioScript(defaultConfig?: RemixAudioRuntimeConfig | null): string {
  const recipes = serializedAudioPackRecipes();
  const initial = defaultConfig
    ? {
        soundId: normalizeSoundId(defaultConfig.soundId),
        ...(defaultConfig.bgm ? { bgm: defaultConfig.bgm } : {}),
        bgmEnabled: defaultConfig.bgmEnabled !== false,
      }
    : null;

  return `<script data-om-remix-audio="1">(function(){
if(window.__OM_REMIX_AUDIO__)return;
window.__OM_REMIX_AUDIO__=true;

var RECIPES=${escapeInlineJson(recipes)};
var INITIAL=${escapeInlineJson(initial)};
var isHost=false;
try{
  var s=window.location&&typeof window.location.search==="string"?window.location.search:"";
  if(s&&typeof URLSearchParams==="function")isHost=new URLSearchParams(s).get("omRemixHost")==="1";
}catch(_){}

var state={
  soundId:(!isHost&&INITIAL&&INITIAL.soundId)?INITIAL.soundId:"${ORIGINAL_SOUND_ID}",
  bgm:(!isHost&&INITIAL&&typeof INITIAL.bgm==="string")?INITIAL.bgm:"",
  bgmEnabled:(!isHost&&INITIAL)?(INITIAL.bgmEnabled!==false):true,
  paused:false,
  unlocked:false
};

function activeRecipe(){
  return state.soundId&&state.soundId!=="${ORIGINAL_SOUND_ID}"?RECIPES[state.soundId]||null:null;
}

function quantizeHz(raw,recipe){
  var hz=Number(raw);
  if(!recipe||!Number.isFinite(hz)||hz<=25)return raw;
  var scaled=hz*(recipe.pitchRatio||1);
  if(scaled<55)scaled=55;
  if(scaled>4200)scaled=4200;
  var midi=69+12*(Math.log(scaled/440)/Math.LN2);
  var oct=Math.floor(midi/12);
  var pc=((midi%12)+12)%12;
  var scale=recipe.scale;
  var best=scale[0];
  var bestDist=99;
  for(var i=0;i<scale.length;i++){
    var d=Math.abs(scale[i]-pc);
    var wrap=Math.min(d,12-d);
    if(wrap<bestDist){bestDist=wrap;best=scale[i];}
  }
  var snapped=oct*12+best;
  return 440*Math.pow(2,(snapped-69)/12);
}

var chains=new WeakMap();
var trackedContexts=[];
var ownNodes=new WeakSet();
var primaryCtx=null;
var fallbackCtx=null;
var internalOsc=false;

// Track passive oscillator notes (no recent user gesture) to avoid layering a second synth BGM
// on top of templates that already run their own continuous WebAudio melody loop (e.g. tile-stack).
var lastGestureAt=0;
var passiveNoteTimes=[];
var gameHasOwnBgm=false;

function noteExternalOsc(){
  var now=Date.now();
  if(!lastGestureAt||now-lastGestureAt<2000)return;
  passiveNoteTimes.push(now);
  while(passiveNoteTimes.length&&now-passiveNoteTimes[0]>5000)passiveNoteTimes.shift();
  if(passiveNoteTimes.length>=6&&!gameHasOwnBgm){
    gameHasOwnBgm=true;
    stopSynthBgm();
  }
}

var AudioNodeProto=typeof AudioNode!=="undefined"?AudioNode.prototype:null;
var prevConnect=AudioNodeProto?AudioNodeProto.connect:null;
var prevDisconnect=AudioNodeProto?AudioNodeProto.disconnect:null;

function applyChain(chain){
  if(!chain)return;
  var r=activeRecipe();
  var ctx=chain.ctx;
  try{
    var t=ctx.currentTime||0;
    if(!r){
      chain.filter.type="allpass";
      if(chain.gain.gain.setTargetAtTime)chain.gain.gain.setTargetAtTime(1,t,0.015);
      else chain.gain.gain.value=1;
      return;
    }
    chain.filter.type=r.filterType||"allpass";
    chain.filter.frequency.value=r.filterFreq||2000;
    chain.filter.Q.value=r.filterQ||0.7;
    if(r.filterType==="highshelf"&&typeof r.filterGainDb==="number"){
      chain.filter.gain.value=r.filterGainDb;
    }
    var g=typeof r.gainScale==="number"?r.gainScale:1;
    if(chain.gain.gain.setTargetAtTime)chain.gain.gain.setTargetAtTime(g,t,0.015);
    else chain.gain.gain.value=g;
  }catch(_){}
}

function ensureChain(ctx){
  if(!ctx||!prevConnect)return null;
  var existing=chains.get(ctx);
  if(existing)return existing;
  try{
    var dest=ctx.destination;
    if(!dest)return null;
    var filter=ctx.createBiquadFilter();
    var gain=ctx.createGain();
    ownNodes.add(filter);
    ownNodes.add(gain);
    prevConnect.call(filter,gain);
    prevConnect.call(gain,dest);
    var entry={ctx:ctx,dest:dest,filter:filter,gain:gain};
    chains.set(ctx,entry);
    trackedContexts.push(entry);
    if(!primaryCtx&&ctx!==fallbackCtx)primaryCtx=ctx;
    applyChain(entry);
    return entry;
  }catch(_){return null;}
}

function updateAllChains(){
  for(var i=trackedContexts.length-1;i>=0;i--){
    var entry=trackedContexts[i];
    if(!entry||!entry.ctx||entry.ctx.state==="closed"){
      trackedContexts.splice(i,1);
      continue;
    }
    applyChain(entry);
  }
}

if(AudioNodeProto&&prevConnect){
  AudioNodeProto.connect=function(dest){
    try{
      if(dest&&this&&this.context&&dest===this.context.destination&&!ownNodes.has(this)){
        var ch=ensureChain(this.context);
        if(ch){
          var args=Array.prototype.slice.call(arguments);
          args[0]=ch.filter;
          return prevConnect.apply(this,args);
        }
      }
    }catch(_){}
    return prevConnect.apply(this,arguments);
  };
}

if(AudioNodeProto&&prevDisconnect){
  AudioNodeProto.disconnect=function(dest){
    try{
      if(dest&&this&&this.context&&dest===this.context.destination&&!ownNodes.has(this)){
        var ch=chains.get(this.context);
        if(ch)return prevDisconnect.call(this,ch.filter);
      }
    }catch(_){}
    return prevDisconnect.apply(this,arguments);
  };
}

var BaseCtxProto=typeof BaseAudioContext!=="undefined"?BaseAudioContext.prototype:(typeof AudioContext!=="undefined"?AudioContext.prototype:null);
if(BaseCtxProto&&typeof BaseCtxProto.createOscillator==="function"){
  var origCreateOsc=BaseCtxProto.createOscillator;
  BaseCtxProto.createOscillator=function(){
    var osc=origCreateOsc.apply(this,arguments);
    if(internalOsc)return osc;
    if(this&&this!==fallbackCtx&&!primaryCtx&&typeof this.resume==="function"){
      primaryCtx=this;
      ensureChain(this);
    }
    noteExternalOsc();
    var r=activeRecipe();
    if(!r)return osc;
    try{
      var oscProto=Object.getPrototypeOf(osc);
      var typeDesc=oscProto?Object.getOwnPropertyDescriptor(oscProto,"type"):null;
      if(typeDesc&&typeDesc.set&&typeDesc.get){
        typeDesc.set.call(osc,r.wave);
        Object.defineProperty(osc,"type",{
          configurable:true,
          get:function(){return typeDesc.get.call(osc);},
          set:function(v){
            var cur=activeRecipe();
            return typeDesc.set.call(osc,cur?cur.wave:v);
          }
        });
      }else{
        osc.type=r.wave;
      }
      if(r.detune&&osc.detune)osc.detune.value=r.detune;
      var fp=osc.frequency;
      if(fp){
        var ramped=false;
        var baseHz=0;
        var origSet=fp.setValueAtTime?fp.setValueAtTime.bind(fp):null;
        if(origSet){
          fp.setValueAtTime=function(v,t){
            var cur=activeRecipe();
            var q=cur?quantizeHz(v,cur):v;
            if(!baseHz)baseHz=q;
            return origSet(q,t);
          };
        }
        var origExp=fp.exponentialRampToValueAtTime?fp.exponentialRampToValueAtTime.bind(fp):null;
        if(origExp){
          fp.exponentialRampToValueAtTime=function(v,t){
            ramped=true;
            var cur=activeRecipe();
            var q=cur?Math.max(20,quantizeHz(v,cur)):v;
            return origExp(q,t);
          };
        }
        var origLin=fp.linearRampToValueAtTime?fp.linearRampToValueAtTime.bind(fp):null;
        if(origLin){
          fp.linearRampToValueAtTime=function(v,t){
            ramped=true;
            var cur=activeRecipe();
            return origLin(cur?quantizeHz(v,cur):v,t);
          };
        }
        var paramProto=Object.getPrototypeOf(fp);
        var valDesc=paramProto?Object.getOwnPropertyDescriptor(paramProto,"value"):null;
        if(valDesc&&valDesc.set&&valDesc.get){
          Object.defineProperty(fp,"value",{
            configurable:true,
            get:function(){return valDesc.get.call(fp);},
            set:function(v){
              var cur=activeRecipe();
              var q=cur?quantizeHz(v,cur):v;
              if(!baseHz)baseHz=q;
              return valDesc.set.call(fp,q);
            }
          });
        }
        if(r.pitchDrop&&typeof osc.start==="function"){
          var origStart=osc.start.bind(osc);
          osc.start=function(when){
            try{
              var cur=activeRecipe();
              if(cur&&cur.pitchDrop&&!ramped){
                var startT=typeof when==="number"&&Number.isFinite(when)?when:(osc.context.currentTime||0);
                var startHz=baseHz||(valDesc&&valDesc.get?valDesc.get.call(fp):440);
                if(origExp&&startHz>40){
                  origExp(Math.max(40,startHz*cur.pitchDrop),startT+0.075);
                }
              }
            }catch(_){}
            return origStart.apply(this,arguments);
          };
        }
      }
    }catch(_){}
    return osc;
  };
}

if(BaseCtxProto&&typeof BaseCtxProto.createBufferSource==="function"){
  var origCreateBuf=BaseCtxProto.createBufferSource;
  BaseCtxProto.createBufferSource=function(){
    var src=origCreateBuf.apply(this,arguments);
    if(this&&this!==fallbackCtx&&!primaryCtx&&typeof this.resume==="function"){
      primaryCtx=this;
      ensureChain(this);
    }
    var r=activeRecipe();
    if(r&&r.bufferRate&&r.bufferRate!==1&&src&&src.playbackRate){
      try{src.playbackRate.value=r.bufferRate;}catch(_){}
    }
    return src;
  };
}

// --- Ambient synth BGM & custom uploaded BGM ---
var bgmTimer=null;
var bgmStep=0;
var bgmAudioEl=null;
var bgmAudioSrc="";

function getBgmContext(){
  if(primaryCtx&&primaryCtx.state!=="closed")return primaryCtx;
  if(fallbackCtx&&fallbackCtx.state!=="closed")return fallbackCtx;
  var Ctor=window.AudioContext||window.webkitAudioContext;
  if(typeof Ctor!=="function")return null;
  try{
    fallbackCtx=new Ctor();
    return fallbackCtx;
  }catch(_){return null;}
}

function stopSynthBgm(){
  if(bgmTimer!==null){
    window.clearInterval(bgmTimer);
    bgmTimer=null;
  }
}

function stopCustomBgm(clearSrc){
  if(!bgmAudioEl)return;
  try{bgmAudioEl.pause();}catch(_){}
  if(clearSrc){
    try{bgmAudioEl.removeAttribute("src");bgmAudioEl.load();}catch(_){}
    bgmAudioSrc="";
  }
}

function playSynthStep(recipe){
  if(state.paused||document.hidden||!state.unlocked||gameHasOwnBgm||state.bgm)return;
  var ctx=primaryCtx&&primaryCtx.state!=="closed"?primaryCtx:fallbackCtx;
  if(!ctx||ctx.state!=="running")return;
  var notes=recipe.bgmNotes;
  if(!notes||!notes.length)return;
  var hz=notes[bgmStep%notes.length];
  bgmStep=(bgmStep+1)%notes.length;
  if(!hz||hz<=0)return;
  try{
    internalOsc=true;
    var osc=ctx.createOscillator();
    internalOsc=false;
    var g=ctx.createGain();
    ownNodes.add(osc);
    ownNodes.add(g);
    var t=ctx.currentTime;
    osc.type=recipe.bgmWave||"sine";
    osc.frequency.setValueAtTime(hz,t);
    var vol=recipe.bgmVol||0.025;
    var dec=recipe.bgmDecay||0.22;
    g.gain.setValueAtTime(0.0001,t);
    g.gain.linearRampToValueAtTime(vol,t+0.015);
    g.gain.exponentialRampToValueAtTime(0.0001,t+dec);
    prevConnect.call(osc,g);
    prevConnect.call(g,ctx.destination);
    osc.start(t);
    osc.stop(t+dec+0.02);
  }catch(_){internalOsc=false;}
}

function syncBgm(){
  if(state.paused||document.hidden||!state.unlocked){
    stopSynthBgm();
    stopCustomBgm(false);
    return;
  }
  if(state.bgm&&state.bgmEnabled){
    stopSynthBgm();
    try{
      if(!bgmAudioEl){
        bgmAudioEl=new Audio();
        bgmAudioEl.loop=true;
        bgmAudioEl.preload="auto";
        bgmAudioEl.volume=0.36;
      }
      if(bgmAudioSrc!==state.bgm){
        bgmAudioSrc=state.bgm;
        bgmAudioEl.src=state.bgm;
        bgmAudioEl.currentTime=0;
      }
      var p=bgmAudioEl.play();
      if(p&&typeof p.catch==="function")p.catch(function(){});
    }catch(_){}
    return;
  }
  stopCustomBgm(!state.bgm);
  var r=activeRecipe();
  if(!r||!state.bgmEnabled||gameHasOwnBgm||!r.bgmNotes||!r.bgmNotes.length){
    stopSynthBgm();
    return;
  }
  var ctx=getBgmContext();
  if(ctx&&ctx.state==="suspended"&&typeof ctx.resume==="function"){
    ctx.resume().catch(function(){});
  }
  stopSynthBgm();
  bgmStep=0;
  var stepMs=Math.max(120,r.bgmStepMs||260);
  playSynthStep(r);
  bgmTimer=window.setInterval(function(){
    var cur=activeRecipe();
    if(!cur||!state.bgmEnabled){stopSynthBgm();return;}
    playSynthStep(cur);
  },stepMs);
}

function isSafeBgmSrc(raw){
  if(typeof raw!=="string")return false;
  var s=raw.trim();
  if(!s)return false;
  if(/^data:audio\\/[a-z0-9.+-]+;base64,/i.test(s))return true;
  if(/^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(s)&&s.indexOf("..")===-1&&s.length<=240)return true;
  return false;
}

function applyAudioState(next){
  if(!next||typeof next!=="object")return;
  if(typeof next.soundId==="string"){
    state.soundId=RECIPES[next.soundId]?next.soundId:"${ORIGINAL_SOUND_ID}";
  }
  if(next.bgm===null||next.bgm===""){
    state.bgm="";
  }else if(isSafeBgmSrc(next.bgm)){
    state.bgm=next.bgm.trim();
  }
  if(typeof next.bgmEnabled==="boolean"){
    state.bgmEnabled=next.bgmEnabled;
  }
  updateAllChains();
  syncBgm();
}

function onGesture(){
  lastGestureAt=Date.now();
  if(!state.unlocked){
    state.unlocked=true;
    syncBgm();
  }else if(state.bgm&&state.bgmEnabled&&bgmAudioEl&&bgmAudioEl.paused&&!state.paused&&!document.hidden){
    var p=bgmAudioEl.play();
    if(p&&typeof p.catch==="function")p.catch(function(){});
  }else if(activeRecipe()&&state.bgmEnabled&&!gameHasOwnBgm&&bgmTimer===null&&!state.paused&&!document.hidden){
    syncBgm();
  }
}

window.addEventListener("pointerdown",onGesture,{capture:true,passive:true});
window.addEventListener("keydown",onGesture,{capture:true,passive:true});
window.addEventListener("touchstart",onGesture,{capture:true,passive:true});
document.addEventListener("visibilitychange",function(){syncBgm();});

window.addEventListener("message",function(ev){
  var d=ev&&ev.data;
  if(!d||typeof d!=="object")return;
  if(d.type==="og-audio"){
    applyAudioState(d);
  }else if(d.type==="og-pause"){
    state.paused=true;
    syncBgm();
  }else if(d.type==="og-resume"){
    state.paused=false;
    syncBgm();
  }
});

try{
  if(window.parent&&window.parent!==window){
    window.parent.postMessage({type:"om:remix-audio-ready"},"*");
  }
}catch(_){}
})();</script>`;
}

/**
 * Injects the remix audio runtime script inside `<head>` if not already present.
 * Note: call BEFORE `injectGameAudioBridgeHtml` / `injectAudioGuardHtml` when prepending after
 * `<head>` so the mute/volume bridge wraps `AudioNode.prototype.connect` first at runtime.
 */
export function injectRemixAudioHtml(
  rawHtml: Buffer | string,
  defaultConfig?: RemixAudioRuntimeConfig | null,
): Buffer {
  const html = Buffer.isBuffer(rawHtml) ? rawHtml.toString('utf8') : rawHtml;
  if (!html || /<script\b[^>]*\bdata-om-remix-audio\b/i.test(html)) {
    return Buffer.isBuffer(rawHtml) ? rawHtml : Buffer.from(html, 'utf8');
  }
  const script = buildRemixAudioScript(defaultConfig);
  let out: string;
  if (/<head\b[^>]*>/i.test(html)) {
    out = html.replace(/<head\b[^>]*>/i, match => `${match}\n${script}`);
  } else if (/<html\b[^>]*>/i.test(html)) {
    out = html.replace(/<html\b[^>]*>/i, match => `${match}\n<head>\n${script}\n</head>`);
  } else if (/<!doctype[^>]*>/i.test(html)) {
    out = html.replace(/<!doctype[^>]*>/i, match => `${match}\n${script}`);
  } else {
    out = `${script}\n${html}`;
  }
  return Buffer.from(out, 'utf8');
}
