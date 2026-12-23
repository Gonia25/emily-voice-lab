// v29: turn written numbers, money, times, dates, phone numbers and
// abbreviations into the words a person would actually say, and drop any
// markdown, before text reaches the neural voice. Words are never dropped.
const ones=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const ordinals={one:'first',two:'second',three:'third',five:'fifth',eight:'eighth',nine:'ninth',twelve:'twelfth'};
export function cardinal(n){
 n=Math.floor(Math.abs(Number(n)));
 if(!Number.isFinite(n))return '';
 if(n<20)return ones[n];
 if(n<100)return tens[Math.floor(n/10)]+(n%10?' '+ones[n%10]:'');
 if(n<1000)return ones[Math.floor(n/100)]+' hundred'+(n%100?' '+cardinal(n%100):'');
 for(const [v,name] of [[1e12,'trillion'],[1e9,'billion'],[1e6,'million'],[1e3,'thousand']])
  if(n>=v)return cardinal(Math.floor(n/v))+' '+name+(n%v?(n%v<100?' and ':' ')+cardinal(n%v):'');
 return String(n);
}
export function ordinal(n){
 const words=cardinal(n).split(' ');let last=words.pop();
 const m=last.match(/^(.*?)([a-z]+)$/);let head=m[1],w=m[2];
 if(ordinals[w])w=ordinals[w];else if(w.endsWith('y'))w=w.slice(0,-1)+'ieth';else w+='th';
 words.push(head+w);return words.join(' ');
}
const digits=s=>String(s).replace(/\D/g,'').split('').map(d=>ones[Number(d)]).join(' ');
function plainNumber(raw){
 const clean=raw.replace(/,/g,'');
 if(clean.includes('.')){const [a,b]=clean.split('.');return cardinal(a)+' point '+digits(b)}
 // Leading zeros and long digit strings (IDs, codes) are read digit by digit.
 if(/^0\d/.test(clean)||clean.length>12)return digits(clean);
 return cardinal(Number(clean));
}
function year(y){
 y=Number(y);
 if(y>=2000&&y<=2009)return y===2000?'two thousand':y===2001?'two thousand one':'two thousand '+ones[y-2000];
 if(y>=2010&&y<=2099)return 'twenty '+cardinal(y-2000);
 if(y>=1100&&y<=1999&&y%1000>=100){const hi=Math.floor(y/100),lo=y%100;return cardinal(hi)+' '+(lo===0?'hundred':lo<10?'oh '+ones[lo]:cardinal(lo))}
 return cardinal(y);
}
function money(intPart,cents,unit,sub){
 const n=Number(intPart.replace(/,/g,''));let out;
 if(n>=1e6||!cents||Number(cents)===0){out=cardinal(n)+' '+unit+(n===1?'':'s');if(cents&&Number(cents))out+=' and '+cardinal(Number(cents))+' '+sub+(Number(cents)===1?'':'s')}
 else out=cardinal(n)+' '+unit+(n===1?'':'s')+' and '+cardinal(Number(cents))+' '+sub+(Number(cents)===1?'':'s');
 if(n===0&&cents)out=cardinal(Number(cents))+' '+sub+(Number(cents)===1?'':'s');
 return out;
}
const months='January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec';
const abbrev=[[/\b(?:Mr)\.\s*/g,'Mister '],[/\bMrs\.\s*/g,'Missus '],[/\bMs\.\s*/g,'Miz '],[/\bDr\.\s*/g,'Doctor '],[/\bProf\.\s*/g,'Professor '],[/\bSt\.\s+(?=[A-Z])/g,'Saint '],
 [/\bAve\.?(?=\s|$|,)/g,'Avenue'],[/\bBlvd\.?/g,'Boulevard'],[/\bRd\.(?=\s|$|,)/g,'Road'],[/\b(?:approx)\./gi,'approximately'],[/\bvs\.?\s/gi,'versus '],[/\betc\./gi,'et cetera'],
 [/\be\.g\.,?\s/gi,'for example, '],[/\bi\.e\.,?\s/gi,'that is, '],[/\bhrs?\b\.?/g,'hours'],[/\bmins\b\.?/g,'minutes'],[/\bappt\b\.?/gi,'appointment'],[/\bETA\b/g,'E T A'],[/\bASAP\b/g,'as soon as possible'],
 [/\bSUV\b/g,'S U V'],[/\bSUVs\b/g,'S U Vs'],[/\bAPR\b/g,'A P R'],[/\bMPG\b/gi,'miles per gallon'],[/\bVIN\b/g,'V I N'],[/\bID\b/g,'I D'],[/\bNo\.\s*(?=\d)/g,'number '],[/\bmph\b/g,'miles per hour'],[/\bmi\b\.?(?=\s|$|[,.])/g,'miles'],[/\bkm\b/g,'kilometers']];
export function speakableText(text){
 let s=String(text||'');
 // Markdown and formatting.
 s=s.replace(/<[^>]+>/g,' ').replace(/^\s{0,3}#{1,6}\s+/gm,'').replace(/^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/gm,'')
  .replace(/\*\*([^*]+)\*\*/g,'$1').replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g,'$1$2').replace(/`+/g,'')
  .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g,'$1').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu,'');
 s=s.replace(/&/g,' and ');
 for(const [re,rep] of abbrev)s=s.replace(re,rep);
 // Phone numbers: 555-123-4567, (555) 123-4567, 555.123.4567, +1 555 123 4567.
 s=s.replace(/(?<![\d\w])(?:\+?1[\s.-])?(?:\(\d{3}\)\s*|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?!\d)/g,m=>{
  const d=m.replace(/\D/g,'');const lead=d.length===11?'one, ':'';const t=d.slice(-10);
  return lead+digits(t.slice(0,3))+', '+digits(t.slice(3,6))+', '+digits(t.slice(6));
 });
 // Times: 1 p.m., 2:30 PM, 10:05am, 14:30 is left as numbers.
 s=s.replace(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\.?(?![a-z])/gi,(m,h,mi,ap)=>{
  h=Number(h);if(h>12)return m;
  let out=cardinal(h);
  if(mi!==undefined){const mm=Number(mi);out+=mm===0?'':mm<10?' oh '+ones[mm]:' '+cardinal(mm)}
  return out+' '+(ap.toLowerCase()==='a'?'A M':'P M');
 });
 s=s.replace(/\b(\d{1,2}):(\d{2})(?!\d|\s*[ap]\.?m)/gi,(m,h,mi)=>{const mm=Number(mi);return cardinal(Number(h))+(mm===0?" o'clock":mm<10?' oh '+ones[mm]:' '+cardinal(mm))});
 // Money.
 s=s.replace(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g,(m,a,c)=>money(a,c?c.padEnd(2,'0'):'', 'dollar','cent'));
 s=s.replace(/\u20ac\s?(\d+(?:,\d{3})*)(?:\.(\d{1,2}))?/g,(m,a,c)=>money(a,c?c.padEnd(2,'0'):'','euro','cent'));
 s=s.replace(/\u00a3\s?(\d+(?:,\d{3})*)(?:\.(\d{1,2}))?/g,(m,a,c)=>money(a,c?c.padEnd(2,'0'):'','pound','penny').replace('pennys','pence'));
 s=s.replace(/\b(\d+(?:\.\d+)?)\s*%/g,(m,n)=>plainNumber(n)+' percent');
 // Decades: 1990s, '90s.
 s=s.replace(/\b(\d{2}|\d{4})'?s\b/g,(m,y)=>{const yy=y.length===2?1900+Number(y):Number(y);return year(Math.floor(yy/10)*10).replace(/y$/,'ie')+'s'});
 // Dates: March 3rd, 3 March, 12/24/2026 is left alone except ordinal day.
 s=s.replace(new RegExp('\\b('+months+')\\.?\\s+(\\d{1,2})(st|nd|rd|th)?\\b(?!:)','g'),(m,mo,d)=>mo+' '+ordinal(Number(d)));
 s=s.replace(new RegExp('\\b(\\d{1,2})(st|nd|rd|th)\\s+(?:of\\s+)?('+months+')\\b','g'),(m,d,suf,mo)=>ordinal(Number(d))+' of '+mo);
 s=s.replace(/\b(\d{1,2})(st|nd|rd|th)\b/g,(m,d)=>ordinal(Number(d)));
 // Numeric dates like 12/24 or 3/5/2026.
 s=s.replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g,(m,a,b,y)=>Number(a)>12||Number(b)>31?m:cardinal(Number(a))+' '+cardinal(Number(b))+(y?', '+(y.length===4?year(y):cardinal(Number(y))):''));
 s=s.replace(/(\w)\/(\w)/g,'$1 or $2');
 // Years with context words or standalone 19xx/20xx.
 s=s.replace(/\b(in|since|by|from|until|till|before|after|around|year|model|of)\s+(1[1-9]\d{2}|20\d{2})\b/gi,(m,w,y)=>w+' '+year(y));
 s=s.replace(/\b(19\d{2}|20\d{2})\b(?!\s*(?:dollars|miles|percent))/g,(m,y)=>year(y));
 // Remaining numbers.
 s=s.replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\b/g,m=>plainNumber(m));
 return s.replace(/\s+/g,' ').trim();
}
