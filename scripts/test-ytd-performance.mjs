import assert from 'node:assert'
import { computeYearPerformance } from '../src/lib/ytdPerformance.js'
const mkdates=(y)=>{const out=[];for(let m=0;m<12;m++)for(const d of [3,10,17,24]){out.push(`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`)}return out}
const today=new Date(2026,11,18)
const days=['2025-12-30',...mkdates(2026)].filter(d=>d<='2026-12-18')

// 1) one stock, 10 shares held all year, price 100 -> 110 linearly. Expect +100 and +10%
let ser={ABC:days.map((d,i)=>[d,100+10*i/(days.length-1)]),USDCAD:days.map(d=>[d,1.0])}
let r=computeYearPerformance({stocks:[{id:'a',symbol:'ABC',currency:'CAD',shares:10,account_type:'RRSP'}],transactions:[],dividends:[],series:ser,livePrices:{ABC:110},globalCurrency:'CAD',today})
console.log('1) held all year:', r.summary.priceResult.toFixed(2), r.summary.returnPct.toFixed(2)+'%', '| first point', r.points[0]['Total Portfolio'], r.points[0].date)
assert(Math.abs(r.summary.priceResult-100)<1e-6); assert(Math.abs(r.summary.returnPct-10)<0.01); assert.equal(r.points[0]['Total Portfolio'],0)

// 2) same but buy 10 more on 2026-06-17 at the then-price: result = 10*10 + 10*(110-p6)
const p6=ser.ABC.find(x=>x[0]==='2026-06-17')[1]
r=computeYearPerformance({stocks:[{id:'a',symbol:'ABC',currency:'CAD',shares:20,account_type:'RRSP'}],transactions:[{stock_id:'a',type:'buy',shares:10,price:p6,date:'2026-06-17'}],dividends:[],series:ser,livePrices:{ABC:110},globalCurrency:'CAD',today})
const exp=100+10*(110-p6)
console.log('2) with a mid-year buy:', r.summary.priceResult.toFixed(2),'expected',exp.toFixed(2),'| net purchases',r.summary.netPurchases.toFixed(2))
assert(Math.abs(r.summary.priceResult-exp)<1e-6)

// 3) dividends add to the result
r=computeYearPerformance({stocks:[{id:'a',symbol:'ABC',currency:'CAD',shares:10,account_type:'RRSP'}],transactions:[],dividends:[{stock_id:'a',date:'2026-03-10',amount:25,currency:'CAD'},{stock_id:'a',date:'2025-12-20',amount:99,currency:'CAD'}],series:ser,livePrices:{ABC:110},globalCurrency:'CAD',today})
console.log('3) dividends:', r.summary.dividends, '(the Dec 2025 one is ignored) total', r.summary.totalResult.toFixed(2))
assert.equal(r.summary.dividends,25); assert(Math.abs(r.summary.totalResult-125)<1e-6)

// 4) USD holding, FX moves 1.30 -> 1.40 with a flat USD price: result is the FX effect only
const fx=days.map((d,i)=>[d,1.30+0.10*i/(days.length-1)])
r=computeYearPerformance({stocks:[{id:'u',symbol:'XYZ',currency:'USD',shares:10,account_type:'TFSA'}],transactions:[],dividends:[],series:{XYZ:days.map(d=>[d,100]),USDCAD:fx},livePrices:{XYZ:100},globalCurrency:'CAD',today,fallbackFx:1.4})
console.log('4) USD stock, flat price, FX 1.30->1.40:',r.summary.priceResult.toFixed(2),'(expected 100.00)')
assert(Math.abs(r.summary.priceResult-100)<1e-6)

// 5) year rollover: on 2027-01-05 the chart restarts at 0 and only 2027 data counts
const d27=['2026-12-30','2027-01-04','2027-01-05']
r=computeYearPerformance({stocks:[{id:'a',symbol:'ABC',currency:'CAD',shares:10,account_type:'RRSP'}],transactions:[],dividends:[{stock_id:'a',date:'2026-12-10',amount:40,currency:'CAD'}],series:{ABC:[['2026-12-30',110],['2027-01-04',111],['2027-01-05',112]],USDCAD:d27.map(d=>[d,1])},livePrices:{ABC:112},globalCurrency:'CAD',today:new Date(2027,0,5)})
console.log('5) Jan 5 2027:',r.points.map(p=>p.date+' '+p['Total Portfolio']).join(' | '),'| 2026 dividend counted:',r.summary.dividends)
assert.deepEqual(r.points.map(p=>p['Total Portfolio']),[0,10,20]); assert.equal(r.summary.dividends,0)

// 6) a holding with no price history is reported, not silently invented
r=computeYearPerformance({stocks:[{id:'a',symbol:'ABC',currency:'CAD',shares:10,account_type:'RRSP'},{id:'z',symbol:'NOPE',currency:'CAD',shares:5,account_type:'RRSP'}],transactions:[],dividends:[],series:ser,livePrices:{ABC:110,NOPE:50},globalCurrency:'CAD',today})
console.log('6) missing history:',r.missing,'| result unaffected:',r.summary.priceResult.toFixed(2))
assert.deepEqual(r.missing,['NOPE']); assert(Math.abs(r.summary.priceResult-100)<1e-6)
console.log('\nall hand-checked scenarios passed')

// 7) a position bought earlier, fully sold in June, and removed from the list: its gain still counts
import { withSoldPositions } from '../src/lib/ytdPerformance.js'
const sold={ABC:days.map((d,i)=>[d,100+10*i/(days.length-1)]),USDCAD:days.map(d=>[d,1.0])}
const tx=[{stock_id:'gone',symbol:'ABC.TO',type:'buy',shares:10,price:90,date:'2024-05-01',account_type:'TFSA'},{stock_id:'gone',symbol:'ABC.TO',type:'sell',shares:10,price:ser.ABC.find(x=>x[0]==='2026-06-17')[1],date:'2026-06-17',account_type:'TFSA'}]
const withGone=withSoldPositions([],tx,2026)
console.log('7) rebuilt sold position:',withGone.map(s=>s.symbol+' '+s.currency+' '+s.account_type).join(','))
r=computeYearPerformance({stocks:withGone,transactions:tx,dividends:[{stock_id:'gone',date:'2026-03-10',amount:5,currency:'CAD'},{stock_id:null,date:'2026-04-01',amount:7,currency:'CAD'}],series:{'ABC.TO':sold.ABC,USDCAD:sold.USDCAD},tickerOf:s=>s.symbol,livePrices:{},globalCurrency:'CAD',today})
const p6b=sold.ABC.find(x=>x[0]==='2026-06-17')[1]
console.log('   price result',r.summary.priceResult.toFixed(2),'expected',(10*(p6b-100)).toFixed(2),'| dividends',r.summary.dividends,'(5 from the sold holding + 7 MISC)')
assert(Math.abs(r.summary.priceResult-10*(p6b-100))<1e-6); assert.equal(r.summary.dividends,12)
console.log('\nall scenarios passed (incl. sold positions and MISC dividends)')
