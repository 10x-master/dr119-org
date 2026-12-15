import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { launchBrowser, sleep } from 'file:///c:/work/dr119-org/tests/cdp.mjs';

const ROOT = 'c:/work/dr119-org';
const SHORTS = path.join(ROOT, 'shorts');
const AUDIO = path.join(SHORTS, 'partner-shorts-v2-audio');
const PHOTOS = path.join(SHORTS, 'longform-v2-photos');
const OUT_SR = 48000, OUT_CH = 2;

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; }
function u16(n) { const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff, 0); return b; }
function box(type, ...parts) { const body = Buffer.concat(parts); return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'ascii'), body]); }
function fullBox(type, v, f, ...parts) { return box(type, Buffer.from([v & 0xff, (f >> 16) & 0xff, (f >> 8) & 0xff, f & 0xff]), ...parts); }
function makeEsds(asc) {
  const ds = Buffer.concat([Buffer.from([0x05, asc.length]), asc]);
  const dc = Buffer.concat([Buffer.from([0x04, 13 + ds.length, 0x40, 0x15, 0, 0, 0, 0, 0x01, 0xf4, 0, 0, 0x01, 0xf4, 0]), ds]);
  const es = Buffer.concat([Buffer.from([0x03, 3 + dc.length + 3, 0, 2, 0]), dc, Buffer.from([0x06, 1, 2])]);
  return fullBox('esds', 0, 0, es);
}
function buildTrack({ id, handlerType, timescale, duration, width, height, stsdEntry, sampleCount, sampleDelta, sampleSizes, keyIndices, chunkOffsets }) {
  const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(duration), Buffer.alloc(8), u16(0), u16(0), u16(handlerType === 'soun' ? 0x0100 : 0), u16(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000), u32((width || 0) << 16), u32((height || 0) << 16));
  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0));
  const hdlr = fullBox('hdlr', 0, 0, u32(0), Buffer.from(handlerType, 'ascii'), Buffer.alloc(12), Buffer.from((handlerType === 'vide' ? 'VideoHandler' : 'SoundHandler') + '\0', 'ascii'));
  const minfHead = handlerType === 'vide' ? fullBox('vmhd', 0, 1, Buffer.alloc(8)) : fullBox('smhd', 0, 0, Buffer.alloc(4));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
  const stszParts = [u32(0), u32(sampleCount)]; for (const sz of sampleSizes) stszParts.push(u32(sz));
  const ch = [fullBox('stsd', 0, 0, u32(1), stsdEntry), fullBox('stts', 0, 0, u32(1), u32(sampleCount), u32(sampleDelta)), fullBox('stsc', 0, 0, u32(1), u32(1), u32(sampleCount), u32(1)), fullBox('stsz', 0, 0, ...stszParts), fullBox('stco', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u32))];
  if (keyIndices?.length) ch.push(fullBox('stss', 0, 0, u32(keyIndices.length), ...keyIndices.map((k) => u32(k + 1))));
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', minfHead, dinf, box('stbl', ...ch))));
}
function muxMp4({ width, height, fps, vSamples, vKeyIndices, avcC, aSamples, aSpecificConfig }) {
  const ftyp = box('ftyp', Buffer.from('isom', 'ascii'), u32(0x200), Buffer.from('isomiso2avc1mp41', 'ascii'));
  const vTs = fps * 1000, vDur = vSamples.length * 1000, aTs = 48000, aDur = aSamples.length * 1024;
  const totalMs = Math.max(Math.round((vDur / vTs) * 1000), Math.round((aDur / aTs) * 1000));
  const vData = Buffer.concat(vSamples), aData = Buffer.concat(aSamples);
  const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), Buffer.alloc(32), u16(0x0018), u16(0xffff), box('avcC', avcC));
  const mp4a = box('mp4a', Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(2), u16(16), u32(0), u32(aTs << 16), makeEsds(aSpecificConfig));
  const buildMoov = (vOff, aOff) => box('moov',
    fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(totalMs), u32(0x00010000), u16(0x0100), Buffer.alloc(10), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000), Buffer.alloc(24), u32(3)),
    buildTrack({ id: 1, handlerType: 'vide', timescale: vTs, duration: vDur, width, height, stsdEntry: avc1, sampleCount: vSamples.length, sampleDelta: 1000, sampleSizes: vSamples.map((b) => b.length), keyIndices: vKeyIndices, chunkOffsets: [vOff] }),
    buildTrack({ id: 2, handlerType: 'soun', timescale: aTs, duration: aDur, stsdEntry: mp4a, sampleCount: aSamples.length, sampleDelta: 1024, sampleSizes: aSamples.map((b) => b.length), chunkOffsets: [aOff] })
  );
  const vOff = ftyp.length + buildMoov(0, 0).length + 8;
  return Buffer.concat([ftyp, buildMoov(vOff, vOff + vData.length), box('mdat', vData, aData)]);
}
function loadWavResample(wavPath) {
  const buf = fs.readFileSync(wavPath), sr = buf.readUInt32LE(24), pcm = buf.subarray(44);
  const n = pcm.length / 2, raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = pcm.readInt16LE(i * 2) / 32768;
  let s = 0, e = n - 1;
  while (s < n && Math.abs(raw[s]) < 0.005) s++;
  while (e > s && Math.abs(raw[e]) < 0.005) e--;
  const tr = raw.slice(Math.max(0, s - 600), Math.min(n, e + 600));
  const out = new Float32Array(Math.floor(tr.length * (OUT_SR / sr)));
  for (let i = 0; i < out.length; i++) { const p = i / (OUT_SR / sr), i0 = Math.floor(p), i1 = Math.min(tr.length - 1, i0 + 1); out[i] = tr[i0] * (1 - (p - i0)) + tr[i1] * (p - i0); }
  return out;
}
function addPop(L, R, sec, f0, f1, g = 0.14) {
  const st = Math.floor(sec * OUT_SR), len = Math.floor(0.14 * OUT_SR);
  for (let i = 0; i < len && st + i < L.length; i++) {
    const p = i / len, s = Math.sin(2 * Math.PI * (f0 + (f1 - f0) * p) * (i / OUT_SR)) * Math.sin(Math.PI * p) * Math.exp(-p * 4.5) * g;
    L[st + i] += s; R[st + i] += s;
  }
}

const RENDER_HTML = (W, H, isVert, slides) => `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><style>html,body{margin:0;padding:0;background:#090d16;overflow:hidden}canvas{display:block}</style></head><body><canvas id="cv" width="${W}" height="${H}"></canvas><script>
(() => {
  const cv=document.getElementById('cv'), ctx=cv.getContext('2d',{alpha:false}), W=${W}, H=${H}, isVert=${isVert};
  const FONT='"Malgun Gothic","Apple SD Gothic Neo",sans-serif', imgs={}, SLIDES=${JSON.stringify(slides)};
  let timeline=null, videoEncoder=null, encodedVideoChunks=[], keyIndices=[], avcCBase64='', sampleIdx=0;
  const b64=(u)=>{let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s);};
  const load=(u)=>new Promise((r)=>{const i=new Image();i.onload=()=>r(i.naturalWidth>0?i:null);i.onerror=()=>r(null);i.src=u+'?t='+Date.now();});
  const clamp=(v)=>Math.max(0,Math.min(1,v));
  const eOut=(t)=>{t=clamp(t);return 1-Math.pow(1-t,3);};
  const eBack=(t)=>{t=clamp(t);const c1=1.70158,c3=c1+1;return 1+c3*Math.pow(t-1,3)+c1*Math.pow(t-1,2);};
  const rr=(x,y,w,h,r)=>{ctx.beginPath();ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();};

  window.__encodeAudio=async(wavUrl)=>{
    const ab=await(await fetch(wavUrl)).arrayBuffer(),dv=new DataView(ab),sr=dv.getUint32(24,true),ch=dv.getUint16(22,true),tot=Math.floor((ab.byteLength-44)/(ch*2));
    const samples=[];let asc=btoa(String.fromCharCode(0x11,0x90));
    const ae=new AudioEncoder({output(c,m){if(m?.decoderConfig?.description){const d=m.decoderConfig.description;asc=b64(d instanceof ArrayBuffer?new Uint8Array(d):new Uint8Array(d.buffer,d.byteOffset,d.byteLength));}const o=new Uint8Array(c.byteLength);c.copyTo(o);samples.push(b64(o));},error(e){console.error(e);}});
    ae.configure({codec:'mp4a.40.2',sampleRate:sr,numberOfChannels:ch,bitrate:128000});
    for(let off=0;off<tot;off+=4096){const fr=Math.min(4096,tot-off),f=new Float32Array(fr*ch);for(let i=0;i<fr*ch;i++)f[i]=dv.getInt16(44+(off*ch+i)*2,true)/32768;const ad=new AudioData({format:'f32',sampleRate:sr,numberOfFrames:fr,numberOfChannels:ch,timestamp:Math.round((off/sr)*1e6),data:f});ae.encode(ad);ad.close();}
    await ae.flush();ae.close();return{samples,ascBase64:asc};
  };
  window.__initRenderer=async(tl)=>{
    timeline=tl;
    const map={p1:'/photo/orion_1.jpg',p2:'/photo/orion_3.jpg',p3:'/photo/orion_2.jpg',p4:'/img/dr119-limited-model.jpg',logo:'/icon/dr119-kakao-mascot-640.png'};
    const st={}; for(const [k,v] of Object.entries(map)){imgs[k]=await load(v);st[k]=imgs[k]?imgs[k].naturalWidth+'x'+imgs[k].naturalHeight:'FAIL';}
    encodedVideoChunks=[];keyIndices=[];sampleIdx=0;
    videoEncoder=new VideoEncoder({output(c,m){if(m?.decoderConfig?.description){const d=m.decoderConfig.description;avcCBase64=b64(d instanceof ArrayBuffer?new Uint8Array(d):new Uint8Array(d.buffer,d.byteOffset,d.byteLength));}const o=new Uint8Array(c.byteLength);c.copyTo(o);if(c.type==='key')keyIndices.push(sampleIdx);encodedVideoChunks.push(b64(o));sampleIdx++;},error(e){console.error(e);}});
    videoEncoder.configure({codec:'avc1.640028',width:W,height:H,bitrate:isVert?4200000:3400000,framerate:tl.fps,avc:{format:'avc'}});
    return st;
  };
  function drawCover(im,x,y,w,h,pr){
    if(!im)return; ctx.save(); rr(x,y,w,h,26); ctx.clip();
    const z=1.03+pr*0.08, ir=im.naturalWidth/im.naturalHeight, br=w/h;
    let dw,dh; if(ir>br){dh=h*z;dw=dh*ir;}else{dw=w*z;dh=dw/ir;}
    ctx.drawImage(im, x+(w-dw)/2-(pr-0.5)*16, y+(h-dh)/2, dw, dh);
    const vg=ctx.createLinearGradient(0,y+h-100,0,y+h); vg.addColorStop(0,'rgba(2,6,23,0)'); vg.addColorStop(1,'rgba(2,6,23,0.86)');
    ctx.fillStyle=vg; ctx.fillRect(x,y+h-100,w,100); ctx.restore();
  }
  function drawFrame(f){
    const t=f/timeline.fps; let si=timeline.scenes.length-1; for(let i=0;i<timeline.scenes.length;i++) if(t<timeline.scenes[i].end){si=i;break;}
    const sc=timeline.scenes[si], lt=Math.max(0,t-sc.start), pr=clamp(lt/Math.max(0.1,sc.end-sc.start)), sl=SLIDES[si];
    const g=ctx.createLinearGradient(0,0,W,H); g.addColorStop(0,'#090D16'); g.addColorStop(0.55,'#111827'); g.addColorStop(1,'#1E1B4B'); ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
    ctx.fillStyle='rgba(255,255,255,0.14)'; ctx.fillRect(0,0,W,isVert?12:6); ctx.fillStyle='#EA1917'; ctx.fillRect(0,0,Math.round(W*(t/timeline.totalSec)),isVert?12:6);

    if(!isVert){
      ctx.fillStyle='#EA1917'; rr(48,24,178,34,17); ctx.fill();
      ctx.fillStyle='#FFF'; ctx.font='900 16px '+FONT; ctx.textAlign='center'; ctx.fillText('초음파닥터119',137,47);
      ctx.textAlign='left'; ctx.fillStyle='#FACC15'; ctx.font='900 16px '+FONT; ctx.fillText('무자본 영업 파트너 공식 안내',240,47);
      ctx.textAlign='right'; ctx.fillStyle='#94A3B8'; ctx.font='700 14px '+FONT; ctx.fillText('중소기업사업전환지원단 · ☎ 1661-0783 · cyshop@naver.com',W-48,47); ctx.textAlign='left';
      const en=eOut(lt/0.45); ctx.save(); ctx.globalAlpha=en;
      ctx.fillStyle='#FACC15'; ctx.font='900 16px '+FONT; ctx.fillText(sl.kicker,48,98,630);
      ctx.fillStyle='#FFF'; ctx.font='900 37px '+FONT; ctx.fillText(sl.h1,48,148,630);
      ctx.fillStyle='#FACC15'; ctx.font='900 35px '+FONT; ctx.fillText(sl.h2,48,198,630);
      sl.cards.forEach((txt,ci)=>{
        const cp=eBack(clamp((lt-0.35-ci*0.4)/0.4)), cy=248+ci*102;
        ctx.save(); ctx.translate(48,cy); ctx.scale(0.95+0.05*cp,0.95+0.05*cp); ctx.globalAlpha=Math.min(1,cp);
        ctx.fillStyle=ci===0?'rgba(234,25,23,0.16)':'rgba(255,255,255,0.08)'; rr(0,0,630,84,18); ctx.fill();
        ctx.strokeStyle=ci===0?'#EA1917':'rgba(255,255,255,0.16)'; ctx.lineWidth=2; ctx.stroke();
        ctx.fillStyle='#F8FAFC'; ctx.font='800 19px '+FONT; ctx.fillText(txt,22,49,586); ctx.restore();
      });
      ctx.restore();
      drawCover(imgs[sl.imgKey],712,92,516,468,pr);
      ctx.strokeStyle='#FACC15'; ctx.lineWidth=3; rr(710,90,520,472,26); ctx.stroke();
      ctx.fillStyle='#FFF'; ctx.font='900 18px '+FONT; ctx.textAlign='center'; ctx.fillText(sl.badge,970,540,480);
      const subTxt=sl.subs[Math.min(sl.subs.length-1,Math.floor(pr*sl.subs.length))];
      ctx.fillStyle='rgba(2,6,23,0.94)'; ctx.fillRect(0,H-90,W,90);
      ctx.fillStyle='rgba(255,255,255,0.06)'; rr(100,H-74,W-200,58,16); ctx.fill(); ctx.strokeStyle='#FACC15'; ctx.lineWidth=2; ctx.stroke();
      ctx.fillStyle='#FFF'; ctx.font='900 24px '+FONT; ctx.fillText(subTxt,W/2,H-36,W-240); ctx.textAlign='left';
    } else {
      ctx.textAlign='center';
      ctx.fillStyle='#EA1917'; rr(W/2-330,68,660,62,31); ctx.fill();
      ctx.fillStyle='#FFF'; ctx.font='900 30px '+FONT; ctx.fillText(sl.kicker,W/2,110,620);
      ctx.font='900 72px '+FONT; ctx.fillStyle='#FFF'; ctx.fillText(sl.h1,W/2,226,W-80);
      ctx.fillStyle='#FACC15'; ctx.fillText(sl.h2,W/2,314,W-80);
      drawCover(imgs[sl.imgKey],90,375,900,680,pr);
      ctx.strokeStyle='#FACC15'; ctx.lineWidth=5; rr(88,373,904,684,28); ctx.stroke();
      ctx.fillStyle='#FFF'; ctx.font='900 30px '+FONT; ctx.fillText(sl.badge,W/2,1022,840);
      sl.cards.forEach((txt,ci)=>{
        const cp=eBack(clamp((lt-0.25-ci*0.35)/0.4)), cy=1110+ci*126;
        ctx.save(); ctx.translate(W/2,cy+52); ctx.scale(cp,cp);
        ctx.fillStyle='rgba(255,255,255,0.10)'; rr(-450,-52,900,104,24); ctx.fill();
        ctx.strokeStyle=ci===0?'#FACC15':'rgba(255,255,255,0.2)'; ctx.lineWidth=3; ctx.stroke();
        ctx.fillStyle='#FFF'; ctx.font='900 33px '+FONT; ctx.fillText(txt,0,12,840); ctx.restore();
      });
      const subTxt=sl.subs[Math.min(sl.subs.length-1,Math.floor(pr*sl.subs.length))];
      ctx.fillStyle='rgba(15,23,42,0.92)'; rr(48,H-345,W-96,104,26); ctx.fill(); ctx.strokeStyle='#FACC15'; ctx.lineWidth=3; ctx.stroke();
      ctx.fillStyle='#FFF'; ctx.font='900 40px '+FONT; ctx.fillText(subTxt,W/2,H-280,W-140);
      ctx.fillStyle='rgba(2,6,23,0.94)'; ctx.fillRect(0,H-150,W,150);
      ctx.fillStyle='#94A3B8'; ctx.font='700 24px '+FONT; ctx.fillText('초음파닥터119 (dr119.org)  ·  ☎ 1661-0783  ·  cyshop@naver.com',W/2,H-72,W-60); ctx.textAlign='left';
    }
  }
  window.__renderBatch=async(s,e)=>{for(let f=s;f<e;f++){drawFrame(f);const vf=new VideoFrame(cv,{timestamp:Math.round((f/timeline.fps)*1e6),duration:Math.round((1/timeline.fps)*1e6)});videoEncoder.encode(vf,{keyFrame:(f%(timeline.fps*2)===0)});vf.close();}};
  window.__flushVideo=async()=>{await videoEncoder.flush();videoEncoder.close();return{count:encodedVideoChunks.length,keyIndices,avcC:avcCBase64};};
  window.__getVideoSlice=(s,e)=>encodedVideoChunks.slice(s,e);
})();
</script></body></html>`;

const PARTNER_SLIDES = [
  { kicker: 'PARTNER 01 · 초기 자본금 0원 · 재고 0원', h1: '10초 만에 시작하는', h2: '자동 확장형 평생 수익 파트너십', cards: ['가입비 · 유지비 · 재고 0원 — 리스크 없는 영업 파트너', '전용 영업코드 + 미니홈피 + QR 스티커 무료 즉시 지원', '현업·부업·창업 누구나 오늘 바로 시작 가능'], imgKey: 'p2', badge: '프리미엄 초음파세척기 파트너 생태계', subs: ['초기 자본금 0원, 재고 0원으로 시작하는 자동 확장형 평생 수익 파트너십!', '초음파닥터119 파트너 신청은 단 10초면 충분합니다'] },
  { kicker: 'PARTNER 02 · 나만의 미니홈피 + QR 스티커', h1: '스티커 한 장만 붙여 두면', h2: '모든 접수가 내 코드로 영구 귀속', cards: ['가입 즉시 내 이름·연락처 전용 미니홈피(p.html) 자동 개설', '식당·카페·인테리어업체에 QR 스티커 전달로 영업 끝', 'AS·신제품·역경매 접수 시 내 코드로 평생 자동 정산'], imgKey: 'p1', badge: '원청 공장이 뒷받침하는 초음파 기술력', subs: ['가입 즉시 전용 미니홈피와 고유 영업코드, QR 스티커 키트가 제공됩니다', '매장에 스티커만 전달해 두시면 모든 접수가 내 코드로 자동 귀속됩니다'] },
  { kicker: 'PARTNER 03 · 5대 수익 파이프라인 자동 확장', h1: '수리 · 350만원 특판 · 포플 · 역경매', h2: '하위 파트너 매출까지 자동 확장!', cards: ['① 업소용 실비 수리 · ② 최신형 한정모델 350만원 특판', '③ 가정용 포플 인테리어 납품 · ④ 주방설비 최저가 역경매', '⑤ 내가 소개한 하위 파트너 실적까지 지속 확장 수익'], imgKey: 'p4', badge: '최신형 한정모델 350만원~ (설치비 포함·2년 AS)', subs: ['업소용 실비 수리부터 350만원 특판, 가정용 포플, 주방설비 역경매까지!', '내가 소개한 하위 파트너 매출까지 5대 수익 파이프라인이 자동 확장됩니다'] },
  { kicker: 'PARTNER 04 · 지금 바로 지역 선점하세요', h1: 'dr119.org 10초 무료 코드 발급', h2: '☎ 1661-0783 · cyshop@naver.com', cards: ['지금 전국에서 지역 선점 파트너 신청이 빠르게 증가 중', '접속: https://dr119.org/partner-apply.html', '주관: 중소기업사업전환지원단 · 상담 ☎ 1661-0783'], imgKey: 'p3', badge: '중소기업사업전환지원단 × 초음파닥터119', subs: ['지금 전국에서 지역 선점 신청이 빠르게 늘어나고 있습니다', '문의: 대표전화 1661-0783 · 이메일 cyshop@naver.com'] }
];

const SHORTS_SLIDES = [
  { kicker: '초음파닥터119 · 모든 초음파 수리', h1: '폐업·단종 세척기', h2: '절대 버리지 마세요!', cards: ['✓ 제조사 폐업·부도 타사 기기 100% 복원', '✓ 포항 원청 공장에서 신품처럼 재생'], imgKey: 'p1', badge: '업소용 초음파세척기 핵심 진동자·히터', subs: ['제조사가 폐업해서 고칠 곳 없는 업소용 초음파세척기!', '버리지 마세요 — 원청 공장에서 신품처럼 100% 복원합니다'] },
  { kicker: '공임나라식 투명 실비 수리', h1: '부품 원가 실비 +', h2: '표준 공임 투명 공개!', cards: ['✓ 28·40·68kHz 진동자·발진기 정밀 교체', '✓ 타사 브랜드·단종 모델 부품 완벽 비축'], imgKey: 'p2', badge: '포항 자체 양산 공장 원청 기술력', subs: ['부품 원가 실비와 표준 공임만 투명하게 받고', '모든 브랜드 업소용 초음파세척기를 수리합니다'] },
  { kicker: '오픈 기념 한정모델 특별 판매', h1: '최신형 업소용', h2: '350만원부터 특판!', cards: ['✓ 현장 설치비 포함 · 2년 무상 AS 보장', '✓ 노후 기기 보상 교체(Trade-in) 가능'], imgKey: 'p4', badge: 'DR119 최신형 한정모델 350만원~', subs: ['새 기기가 필요하신 사장님께는 최신형 한정모델 350만원부터!', '설치비 포함 · 2년 무상 AS까지 보장해 드립니다'] },
  { kicker: '사진 한 장 · 1분 간편 접수', h1: 'dr119.org 바로 접수', h2: '☎ 1661-0783', cards: ['✓ 사진 한 장으로 전국 출장·실비 견적', '✓ 메일 문의: cyshop@naver.com'], imgKey: 'p3', badge: '중소기업사업전환지원단 · 초음파닥터119', subs: ['사진 한 장으로 1분 간편 접수!', '지금 dr119.org 또는 1661-0783으로 바로 문의하세요'] }
];

let dynHtml = '';
const srv = http.createServer((req, res) => {
  const u = (req.url || '/').split('?')[0];
  let fp = null, ct = 'application/octet-stream';
  if (u === '/dyn') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(dynHtml); }
  else if (u.startsWith('/audio/')) { fp = path.join(AUDIO, path.basename(u)); ct = 'audio/wav'; }
  else if (u.startsWith('/photo/')) { fp = path.join(PHOTOS, path.basename(u)); ct = 'image/jpeg'; }
  else if (u.startsWith('/img/')) { fp = path.join(ROOT, 'images', path.basename(u)); ct = 'image/jpeg'; }
  else if (u.startsWith('/icon/')) { fp = path.join(ROOT, 'icons', path.basename(u)); ct = 'image/png'; }
  if (fp && fs.existsSync(fp)) { res.writeHead(200, { 'Content-Type': ct }); return fs.createReadStream(fp).pipe(res); }
  res.writeHead(404); res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + srv.address().port;

const b = await launchBrowser();
try {
  const cdp = b.cdp;
  async function buildOne({ w, h, fps, isVert, clips, slides, outFile }) {
    const t0 = Date.now();
    const voices = clips.map((c) => { const p = loadWavResample(path.join(AUDIO, c)); return { pcm: p, dur: p.length / OUT_SR }; });
    const scenes = []; let cur = 0;
    voices.forEach((v, i) => { const st = cur, vs = st + 0.25, en = vs + v.dur + (i === voices.length - 1 ? 0.85 : 0.4); scenes.push({ start: st, voiceStart: vs, end: en }); cur = en; });
    const totalSec = Math.ceil(cur * fps) / fps, totalFrames = Math.round(totalSec * fps), totalSamples = Math.floor(totalSec * OUT_SR);
    const L = new Float32Array(totalSamples), R = new Float32Array(totalSamples);
    const beatSec = 60 / 112, bassNotes = [130.81, 110.0, 87.31, 98.0], pluckNotes = [523.25, 659.25, 783.99, 659.25, 440.0, 523.25, 659.25, 523.25];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / OUT_SR, bar = Math.floor(t / (beatSec * 4)) % 4, bib = (t % beatSec) / beatSec, ei = Math.floor(t / (beatSec / 2)) % pluckNotes.length, ep = (t % (beatSec / 2)) / (beatSec / 2);
      const ke = Math.exp(-bib * 18), kick = Math.sin(2 * Math.PI * (55 + 60 * ke) * (bib * beatSec)) * ke * 0.034;
      const pluck = Math.sin(2 * Math.PI * pluckNotes[ei] * t) * Math.exp(-ep * 8) * 0.018;
      const bass = Math.sin(2 * Math.PI * bassNotes[bar] * t) * 0.018;
      const fade = Math.min(1, t / 0.8, Math.max(0, (totalSec - t) / 1.2));
      L[i] = (kick + pluck + bass) * fade; R[i] = L[i];
    }
    scenes.forEach((sc) => addPop(L, R, sc.start + 0.05, 440, 880, 0.14));
    voices.forEach((v, idx) => { const off = Math.floor(scenes[idx].voiceStart * OUT_SR); for (let i = 0; i < v.pcm.length && off + i < totalSamples; i++) { L[off + i] += v.pcm[i] * 0.94; R[off + i] += v.pcm[i] * 0.94; } });
    const db = totalSamples * OUT_CH * 2, wav = Buffer.alloc(44 + db);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + db, 4); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(OUT_CH, 22); wav.writeUInt32LE(OUT_SR, 24); wav.writeUInt32LE(OUT_SR * OUT_CH * 2, 28); wav.writeUInt16LE(OUT_CH * 2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(db, 40);
    for (let i = 0; i < totalSamples; i++) { wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4); wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 44 + i * 4 + 2); }
    const mw = `master_${outFile.replace(/[^a-zA-Z0-9]/g, '')}.wav`;
    fs.writeFileSync(path.join(AUDIO, mw), wav);

    dynHtml = RENDER_HTML(w, h, isVert, slides);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await cdp.goto(base + '/dyn'); await sleep(200);
    const resAudio = await cdp.eval(`window.__encodeAudio('/audio/${mw}')`);
    const st = await cdp.eval(`window.__initRenderer(${JSON.stringify({ fps, totalSec, totalFrames, scenes })})`);
    if (Object.values(st).includes('FAIL')) throw new Error('IMG_FAIL: ' + JSON.stringify(st));
    for (let s = 0; s < totalFrames; s += 60) await cdp.eval(`window.__renderBatch(${s}, ${Math.min(totalFrames, s + 60)})`);
    const vMeta = await cdp.eval(`window.__flushVideo()`);
    const vSamples = [];
    for (let i = 0; i < vMeta.count; i += 60) for (const b64 of await cdp.eval(`window.__getVideoSlice(${i}, ${Math.min(vMeta.count, i + 60)})`)) vSamples.push(Buffer.from(b64, 'base64'));
    const mp4 = muxMp4({ width: w, height: h, fps, vSamples, vKeyIndices: vMeta.keyIndices, avcC: Buffer.from(vMeta.avcC, 'base64'), aSamples: resAudio.samples.map((b64) => Buffer.from(b64, 'base64')), aSpecificConfig: Buffer.from(resAudio.ascBase64, 'base64') });
    fs.writeFileSync(path.join(SHORTS, outFile), mp4);
    try { fs.unlinkSync(path.join(AUDIO, mw)); } catch {}
    console.log(`DR119_PS_OK|${outFile}|${(mp4.length / 1048576).toFixed(2)} MB|${totalSec.toFixed(1)}s|elapsed ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }

  await buildOne({ w: 1280, h: 720, fps: 24, isVert: false, clips: ['pt-1.wav', 'pt-2.wav', 'pt-3.wav', 'pt-4.wav'], slides: PARTNER_SLIDES, outFile: 'dr119-partner-guide.mp4' });
  await buildOne({ w: 1080, h: 1920, fps: 30, isVert: true, clips: ['sh-1.wav', 'sh-2.wav', 'sh-3.wav', 'sh-4.wav'], slides: SHORTS_SLIDES, outFile: 'dr119-youtube-shorts.mp4' });
} finally {
  await b.close(); srv.close();
}
