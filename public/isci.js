'use strict';
// Ses işleme: ayrı iş parçacığında çalışır.
function fftPlan(N){const c=new Float64Array(N/2),s=new Float64Array(N/2),r=new Uint32Array(N),b=Math.log2(N);for(let i=0;i<N/2;i++){c[i]=Math.cos(2*Math.PI*i/N);s[i]=Math.sin(2*Math.PI*i/N)}
 for(let i=0;i<N;i++){let x=i,y=0;for(let j=0;j<b;j++){y=y<<1|x&1;x>>=1}r[i]=y}
 return function(re,im,inv){for(let i=0;i<N;i++){const j=r[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
  for(let h=1;h<N;h<<=1){const st=N/(2*h);for(let k=0;k<h;k++){const wr=c[k*st],wi=inv?s[k*st]:-s[k*st];for(let i=k;i<N;i+=2*h){const j=i+h,xr=re[j]*wr-im[j]*wi,xi=re[j]*wi+im[j]*wr;re[j]=re[i]-xr;im[j]=im[i]-xi;re[i]+=xr;im[i]+=xi}}}}}
const adim=(a,b,x)=>{x=(x-a)/(b-a);x=x<0?0:x>1?1:x;return x*x*(3-2*x)};
// sıralı pencerede eskiyi çıkar yeniyi koy
function degis(w,o,n,eski,yeni){let i=o,e=o+n;while(i<e-1&&w[i]!==eski)i++;while(i>o&&w[i-1]>yeni){w[i]=w[i-1];i--}while(i<e-1&&w[i+1]<yeni){w[i]=w[i+1];i++}w[i]=yeni}
function ayir(L,R,sr,mono,ilerle){
 const N=4096,H=1024,K=N/2+1,len=L.length,fft=fftPlan(N),win=new Float64Array(N);for(let i=0;i<N;i++)win[i]=Math.sqrt(.5-.5*Math.cos(2*Math.PI*i/N));
 const T=17,TY=8,F=31,FY=15,D=TY+1;
 const V=new Float32Array(len),B=new Float32Array(len),DL=new Float32Array(len),DR=new Float32Array(len);
 const zam=new Float32Array(K*T),gec=new Float32Array(K*T),sp=new Float32Array(D*K*4),mags=new Float32Array(D*K),cen=new Float32Array(D*K);
 const xy=new Float64Array(K),xx=new Float64Array(K),fs=new Float32Array(F),re=new Float64Array(N),im=new Float64Array(N),r2=new Float64Array(N),i2=new Float64Array(N);
 const vb=new Float32Array(K),bb=new Float32Array(K);for(let k=0;k<K;k++){const f=k*sr/N;bb[k]=1-adim(130,190,f);vb[k]=(1-bb[k])*(1-adim(11000,15000,f))}
 const say=Math.ceil((len+N)/H)+1;
 for(let t=0;t<say+TY;t++){
  const bas=t*H-(N-H);
  if(t<say){for(let i=0;i<N;i++){const p=bas+i,ok=p>=0&&p<len;re[i]=ok?L[p]*win[i]:0;im[i]=ok?R[p]*win[i]:0}fft(re,im,false)}else{re.fill(0);im.fill(0)}
  const y=t%D,ys=y*K,o=(t%T)*K;
  for(let k=0;k<K;k++){const j=(N-k)&(N-1),lr=(re[k]+re[j])/2,li=(im[k]-im[j])/2,rr=(im[k]+im[j])/2,ri=(re[j]-re[k])/2,q=(ys+k)*4;
   sp[q]=lr;sp[q+1]=li;sp[q+2]=rr;sp[q+3]=ri;const e=lr*lr+li*li+rr*rr+ri*ri,m=Math.fround(Math.sqrt(e));mags[ys+k]=m;
   xy[k]=.55*xy[k]+.45*2*(lr*rr+li*ri);xx[k]=.55*xx[k]+.45*e;cen[ys+k]=mono?0:adim(.6,.96,xy[k]/(xx[k]+1e-9));
   degis(zam,k*T,T,gec[o+k],m);gec[o+k]=m}
  const u=t-TY;if(u<0)continue;const ks=(u%D)*K;
  // frekans ekseninde kayan ortanca
  for(let i=0;i<F;i++)fs[i]=mags[ks+Math.min(K-1,Math.abs(i-FY))];fs.sort();
  for(let k=0;k<K;k++){if(k>0){const es=k-1-FY,ye=k+FY;degis(fs,0,F,mags[ks+(es<0?-es:es)],mags[ks+(ye>=K?2*K-2-ye:ye)])}
   const P=fs[FY],A=zam[k*T+TY],p2=P*P,d=adim(.55,.92,p2/(p2+A*A+1e-12)),q=(ks+k)*4,lr=sp[q],li=sp[q+1],rr=sp[q+2],ri=sp[q+3];
   const mr=(lr+rr)/2,mi=(li+ri)/2,gv=cen[ks+k]*vb[k]*(1-d),gb=bb[k]*(1-d),j=(N-k)&(N-1);
   const vr=mr*gv,vi=mi*gv,br=mr*gb,bi=mi*gb,ar=lr*d,ai=li*d,er=rr*d,ei=ri*d;
   re[k]=vr-bi;im[k]=vi+br;r2[k]=ar-ei;i2[k]=ai+er;
   if(j!==k){re[j]=vr+bi;im[j]=br-vi;r2[j]=ar+ei;i2[j]=er-ai}}
  im[0]=im[0]||0;fft(re,im,true);fft(r2,i2,true);const ub=u*H-(N-H),g=1/(2*N);
  for(let i=0;i<N;i++){const p=ub+i;if(p<0||p>=len)continue;const w=win[i]*g;V[p]+=re[i]*w;B[p]+=im[i]*w;DL[p]+=r2[i]*w;DR[p]+=i2[i]*w}
  if(t%200===0)ilerle(t/say)}
 const ML=new Float32Array(len),MR=new Float32Array(len);for(let i=0;i<len;i++){const c=V[i]+B[i];ML[i]=L[i]-c-DL[i];MR[i]=R[i]-c-DR[i]}
 return[V,B,DL,DR,ML,MR]}
// Tonu bozmadan uzat/kısalt (WSOLA). Kesim noktaları kanalların toplamından seçilir, hepsine aynısı uygulanır; ayrılmış kanallar kaymaz.
function uzat(ch,oran,ilerle){const N=4096,H=2048,ARA=640,len=ch[0].length,yeni=Math.max(1,Math.round(len*oran)),S=4,W=N/2/S|0,m=new Float32Array(len);
 for(const x of ch)for(let i=0;i<len;i++)m[i]+=x[i];
 const kl=Math.ceil(len/S)+1,ds=new Float32Array(kl);for(let i=0;i<kl;i++){let a=0;for(let j=0;j<S;j++)a+=m[i*S+j]||0;ds[i]=a}
 const win=new Float32Array(N);for(let i=0;i<N;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/N);
 const out=ch.map(()=>new Float32Array(yeni));let on=-H;const kac=Math.ceil(yeni/H)+1;
 for(let k=0;k<kac;k++){const op=(k-1)*H,hedef=Math.round(op/oran);let p=hedef;
  if(k>0){const dog=on+H,a=Math.round(dog/S);let en=-1e9,ed=0;
   for(let d=-ARA/S;d<=ARA/S;d++){const b=Math.round(hedef/S)+d;let c=0,e=1e-6;for(let i=0;i<W;i+=2){const x=ds[a+i]||0,y=ds[b+i]||0;c+=x*y;e+=y*y}c/=Math.sqrt(e);if(c>en){en=c;ed=b}}
   let b0=ed*S;en=-1e9;for(let d=-S;d<=S;d++){let c=0,e=1e-6;for(let i=0;i<H;i+=3){const x=m[dog+i]||0,y=m[b0+d+i]||0;c+=x*y;e+=y*y}c/=Math.sqrt(e);if(c>en){en=c;p=b0+d}}}
  for(let c=0;c<ch.length;c++){const x=ch[c],y=out[c];for(let i=0;i<N;i++){const q=op+i,z=p+i;if(q>=0&&q<yeni&&z>=0&&z<len)y[q]+=x[z]*win[i]}}
  on=p;if(k%100===0)ilerle(k/kac)}
 return out}
// Yeniden örnekleme (pencereli sinc). r=1.06 yarım ses inceltir ve kısaltır.
function ornekle(x,r){const T=16,F=512,kes=Math.min(1,1/r)*.97,tab=new Float32Array((F+1)*2*T);for(let f=0;f<=F;f++){let s=0;for(let k=0;k<2*T;k++){const d=k-T+1-f/F,w=.5+.5*Math.cos(Math.PI*d/(T+.5)),v=Math.abs(d)<1e-9?kes:Math.sin(Math.PI*kes*d)/(Math.PI*d);tab[f*2*T+k]=Math.abs(d)>T+.5?0:v*w;s+=tab[f*2*T+k]}for(let k=0;k<2*T;k++)tab[f*2*T+k]/=s}
 const n=Math.max(1,Math.floor(x.length/r)),o=new Float32Array(n),L=x.length;for(let i=0;i<n;i++){const p=i*r,b=Math.floor(p),q=Math.round((p-b)*F)*2*T;let a=0;for(let k=0;k<2*T;k++){const j=b-T+1+k;if(j>=0&&j<L)a+=x[j]*tab[q+k]}o[i]=a}return o}
// Dip gürültüsünü temizle: her frekansın en sessiz anlarını gürültü sayar, o seviyenin altını kısar.
function temiz(ch,mik,ilerle){const N=2048,H=512,K=N/2+1,fft=fftPlan(N),win=new Float64Array(N);for(let i=0;i<N;i++)win[i]=Math.sqrt(.5-.5*Math.cos(2*Math.PI*i/N));const taban=Math.pow(10,-(8+26*mik)/20),kat=1.6+2.2*mik;
 return ch.map((x,ci)=>{const say=Math.ceil((x.length+N)/H),re=new Float64Array(N),im=new Float64Array(N),y=new Float32Array(x.length),al=t=>{const b=t*H-(N-H);for(let i=0;i<N;i++){re[i]=(x[b+i]||0)*win[i];im[i]=0}fft(re,im,false);return b};
  const orn=Math.min(say,500),mg=Array.from({length:K},()=>new Float32Array(orn));for(let s=0;s<orn;s++){al(Math.floor(s*say/orn));for(let k=0;k<K;k++)mg[k][s]=Math.hypot(re[k],im[k])}
  const g0=new Float32Array(K);for(let k=0;k<K;k++){mg[k].sort();let a=0;while(a<orn&&mg[k][a]<1e-7)a++;g0[k]=a>=orn?0:mg[k][a+Math.floor((orn-a)*.12)]}const gur=g0.map((v,k)=>(v*2+(g0[k-1]||v)+(g0[k+1]||v))/4*kat);
  const kz=new Float32Array(K).fill(taban);for(let t=0;t<say;t++){const b=al(t);for(let k=0;k<K;k++){const m=re[k]*re[k]+im[k]*im[k],n=gur[k]*gur[k],h=Math.max(taban,m>n?Math.sqrt(1-n/m):0);kz[k]=h>kz[k]?.35*kz[k]+.65*h:.82*kz[k]+.18*h;re[k]*=kz[k];im[k]*=kz[k];if(k&&k<N/2){re[N-k]=re[k];im[N-k]=-im[k]}}
   fft(re,im,true);for(let i=0;i<N;i++){const p=b+i;if(p>=0&&p<x.length)y[p]+=re[i]*win[i]/N/2}if(t%200===0)ilerle((ci+t/say)/ch.length)}return y})}
// Tempo: vuruş enerjisindeki tekrarı arar, sonra ilk vuruşun yerini bulur.
function tempo(ch,sr){const H=512,n=Math.floor(ch[0].length/H),e=new Float32Array(n),ka=new Float32Array(n),N=1024,fft=fftPlan(N),re=new Float64Array(N),im=new Float64Array(N);let on=new Float32Array(N/2);
 for(let t=0;t<n;t++){for(let i=0;i<N;i++){let a=0;for(const x of ch)a+=x[t*H+i]||0;re[i]=a*(.5-.5*Math.cos(2*Math.PI*i/N));im[i]=0}fft(re,im,false);let s=0,kal=0;const y=new Float32Array(N/2);for(let k=1;k<N/2;k++){y[k]=Math.log1p(20*Math.hypot(re[k],im[k]));const d=y[k]-on[k];if(d>0){s+=d;if(k<4)kal+=d}}on=y;e[t]=s;ka[t]=kal}
 const w=16,o=e.map((v,i)=>{let a=0,c=0;for(let j=Math.max(0,i-w);j<Math.min(n,i+w);j++){a+=e[j];c++}return Math.max(0,v-a/c)});let en=-1,bpm=120,faz=0;
 const puan=b=>{const p=60/b*sr/H;let iyi=-1,f0=0;for(let f=0;f<p;f+=.5){let a=0,c=0;for(let x=f;x<n;x+=p){const i=Math.round(x);a+=Math.max(o[i]||0,.6*(o[i-1]||0),.6*(o[i+1]||0));c++}a/=c;if(a>iyi){iyi=a;f0=f}}return[iyi*Math.exp(-.5*Math.pow(Math.log2(b/105)/.55,2)),f0]};
 for(let b=56;b<=190;b+=.5){const[s]=puan(b);if(s>en){en=s;bpm=b}}const m=bpm;en=-1;for(let b=m-1;b<=m+1;b+=.05){const[s,f]=puan(b);if(s>en){en=s;bpm=b;faz=f*H/sr}}const p=60/bpm,dp=f=>{let a=0,c=0;for(let x=f*sr/H;x<n;x+=p*sr/H){const i=Math.round(x);a+=Math.max(ka[i]||0,ka[i-1]||0,ka[i+1]||0);c++}return a/(c||1)};const f2=faz>=p/2?faz-p/2:faz+p/2;if(dp(f2)>dp(faz)*1.15)faz=f2;return{bpm:Math.round(bpm*10)/10,faz:faz+N/2/sr*.5}}
function mp3(L,R,sr,kbps,ilerle){if(!self.lamejs)importScripts('lame.min.js');const e=new lamejs.Mp3Encoder(2,sr,kbps),n=1152,a=new Int16Array(n),b=new Int16Array(n),o=[];
 const s=x=>x>1?32767:x<-1?-32768:x*32767;let c=0;for(let i=0;i<L.length;i+=n){for(let j=0;j<n;j++){a[j]=s(L[i+j]||0);b[j]=s(R[i+j]||0)}const d=e.encodeBuffer(a,b);if(d.length)o.push(new Uint8Array(d));if(++c%300===0)ilerle(i/L.length)}
 const d=e.flush();if(d.length)o.push(new Uint8Array(d));return new Blob(o,{type:'audio/mpeg'})}
self.onmessage=e=>{const m=e.data,il=x=>postMessage({id:m.id,p:x});try{let s;if(m.is==='ayir')s=ayir(m.ch[0],m.ch[1],m.sr,m.mono,il);if(m.is==='uzat'){s=Math.abs(m.oran-1)>1e-4?uzat(m.ch,m.oran,x=>il(x*.8)):m.ch;if(m.ton)s=s.map((c,i)=>{il(.8+.2*i/s.length);return ornekle(c,m.ton)})}if(m.is==='temiz')s=temiz(m.ch,m.mik,il);if(m.is==='tempo')s=tempo(m.ch,m.sr);if(m.is==='mp3')s=mp3(m.ch[0],m.ch[1],m.sr,m.kbps||192,il);
 postMessage({id:m.id,s},Array.isArray(s)?s.map(x=>x.buffer):[])}catch(h){postMessage({id:m.id,h:String(h&&h.message||h)})}};
