const AUDIO_PREF_KEY = 'om.game-feed.audio.v1';

export interface GameAudioPref {
  muted: boolean;
  volume: number;
}

export const DEFAULT_GAME_AUDIO_PREF: GameAudioPref = {
  muted: false,
  volume: 0.7,
};

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GAME_AUDIO_PREF.volume;
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

export function readGameAudioPref(): GameAudioPref {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_GAME_AUDIO_PREF;
    const raw = localStorage.getItem(AUDIO_PREF_KEY);
    if (!raw) return DEFAULT_GAME_AUDIO_PREF;
    const parsed = JSON.parse(raw) as Partial<GameAudioPref> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_GAME_AUDIO_PREF;
    return {
      muted: Boolean(parsed.muted),
      volume:
        typeof parsed.volume === 'number'
          ? clampVolume(parsed.volume)
          : DEFAULT_GAME_AUDIO_PREF.volume,
    };
  } catch {
    return DEFAULT_GAME_AUDIO_PREF;
  }
}

export function writeGameAudioPref(pref: GameAudioPref): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      AUDIO_PREF_KEY,
      JSON.stringify({
        muted: Boolean(pref.muted),
        volume: clampVolume(pref.volume),
      }),
    );
  } catch {
    /* Preference persistence is optional. */
  }
}

export function postGameAudioState(
  frame: HTMLIFrameElement | null,
  pref: GameAudioPref,
): void {
  const win = frame?.contentWindow;
  if (!win) return;
  const muted = Boolean(pref.muted) || pref.volume <= 0;
  const volume = clampVolume(pref.volume);
  try {
    win.postMessage({ type: 'vela:game-audio', muted, volume }, '*');
    win.postMessage({ type: 'om:preview-audio', muted, volume }, '*');
  } catch {
    /* Cross-origin or unloading frames may reject postMessage. */
  }
}

/** Browser-safe inline audio bridge injection for offline bundled blob URLs. */
export function injectGameAudioBridgeText(html: string): string {
  const script = `<script data-om-game-audio-bridge>
(function(){if(window.__omGameAudioBridgeInstalled)return;window.__omGameAudioBridgeInstalled=true;
var state={muted:false,volume:1,hidden:document.visibilityState==='hidden'};
var contexts=new Set();var gainByCtx=new WeakMap();var baseVolByEl=new WeakMap();var mediaEls=new Set();
var origConnect=typeof AudioNode!=='undefined'&&AudioNode.prototype&&AudioNode.prototype.connect;
function clamp(v){return Math.max(0,Math.min(1,Number.isFinite(v)?v:1));}
function effGain(){return state.muted||state.hidden?0:clamp(state.volume);}
function ensureMaster(ctx){if(!ctx||!origConnect)return null;var g=gainByCtx.get(ctx);if(g)return g;try{var d=ctx.destination;if(!d)return null;g=ctx.createGain();g.gain.value=effGain();origConnect.call(g,d);gainByCtx.set(ctx,g);contexts.add(ctx);return g;}catch(_){return null;}}
if(origConnect){AudioNode.prototype.connect=function(t){try{if(t&&this.context&&t===this.context.destination){var g=ensureMaster(this.context);if(g&&this!==g){var a=Array.prototype.slice.call(arguments);a[0]=g;return origConnect.apply(this,a);}}}catch(_){}return origConnect.apply(this,arguments);};}
function applyAudio(){var gain=effGain();contexts.forEach(function(ctx){try{var g=gainByCtx.get(ctx);if(g&&g.gain){if(typeof g.gain.setTargetAtTime==='function')g.gain.setTargetAtTime(gain,ctx.currentTime||0,0.015);else g.gain.value=gain;}if(state.hidden&&ctx.state==='running'&&typeof ctx.suspend==='function')ctx.suspend().catch(function(){});else if(!state.hidden&&!state.muted&&ctx.state==='suspended'&&typeof ctx.resume==='function')ctx.resume().catch(function(){});}catch(_){}});var list=document.querySelectorAll('audio,video');for(var i=0;i<list.length;i++)mediaEls.add(list[i]);mediaEls.forEach(function(el){try{if(!baseVolByEl.has(el))baseVolByEl.set(el,clamp(el.volume));el.muted=state.muted||state.hidden||gain<=0;el.volume=clamp(baseVolByEl.get(el)*clamp(state.volume));}catch(_){}});}
if(typeof HTMLMediaElement!=='undefined'&&HTMLMediaElement.prototype&&HTMLMediaElement.prototype.play){var origPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){mediaEls.add(this);if(!baseVolByEl.has(this))baseVolByEl.set(this,clamp(this.volume));applyAudio();return origPlay.apply(this,arguments);};}
document.addEventListener('visibilitychange',function(){state.hidden=document.visibilityState==='hidden';applyAudio();});
window.addEventListener('pagehide',function(){state.hidden=true;applyAudio();});
window.addEventListener('message',function(ev){if(ev.source!==window.parent)return;var d=ev.data;if(!d||typeof d!=='object'||(d.type!=='vela:game-audio'&&d.type!=='om:game-audio'))return;if(typeof d.muted==='boolean')state.muted=d.muted;if(typeof d.volume==='number'&&Number.isFinite(d.volume))state.volume=clamp(d.volume);applyAudio();});
try{window.parent.postMessage({type:'vela:game-audio-ready'},'*');}catch(_){}
})();
</script>`;
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<body\b[^>]*>/i.test(html)) {
    return html.replace(/<body\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, match => `${match}\n${script}`);
  }
  return `${script}\n${html}`;
}
