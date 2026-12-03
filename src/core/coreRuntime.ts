import {
  rankCoreCandidates, findCoreDecision, isCorePastureCandidate, rankCoreForecasts, rankCoreForecastBoard,
  CoreForecastBoard, CORE_FORECAST_POLICY, type CoreLessonEvidence, type CoreDirection, type CoreForecast,
  type CoreForecastKind, type CoreForecastBoardSummary,
} from './predictionEngine.ts';
import { CoreResearch } from './coreResearch.ts';
import { analyzeDigitWindows, type CoreDigitAnalysis } from './digitAnalysis.ts';
import type { MarketRegistry } from './marketState.ts';
import type { CoreEvidenceStore } from './coreEvidenceStore.ts';

/** Account lessons are refreshed off the quote/buy path. */
export class CoreRuntime {
 readonly research: CoreResearch;
 readonly forecasts: CoreForecastBoard;
 private registry:MarketRegistry;
 private evidence:CoreEvidenceStore;
 private accounts=new Map<string,{lessons:CoreLessonEvidence[];at:number;busy:boolean}>();
 private timer:ReturnType<typeof setInterval>;
 constructor(registry:MarketRegistry,evidence:CoreEvidenceStore){
  this.registry=registry;this.evidence=evidence;
  this.forecasts=new CoreForecastBoard();
  this.research=new CoreResearch(()=>registry.coreMarkets(),evidence);
  this.timer=setInterval(()=>{void evidence.drainEvidenceJobs(4).catch(()=>{});for(const [id,value] of this.accounts)if(Date.now()-value.at>15000)void this.refresh(id);},5000);this.timer.unref();
 }
 close(){clearInterval(this.timer);this.research.close();}
 lessons(accountId:string){return this.accounts.get(accountId)?.lessons??[];}
 async refresh(accountId:string){
  let item=this.accounts.get(accountId);
  if(item?.busy||(item&&Date.now()-item.at<15000))return;
  if(!item){if(this.accounts.size>=500)this.accounts.delete(this.accounts.keys().next().value!);item={lessons:[],at:0,busy:false};this.accounts.set(accountId,item);}
  item.busy=true;
  try{const summaries=await this.evidence.lessonSummaries(accountId);item.lessons=summaries.flatMap(row=>row.engineEvidence?[row.engineEvidence]:[]);item.at=Date.now();}
  catch{item.lessons=[];item.at=Date.now();}
  finally{item.busy=false;}
 }
 candidates(accountId?:string){
  const result=rankCoreCandidates(this.registry.coreMarkets(),accountId?this.lessons(accountId):[]);
  const best=new Map<string,typeof result[number]>();
  for(const candidate of result)if(isCorePastureCandidate(candidate)&&!best.has(candidate.market))best.set(candidate.market,candidate);
  return [...best.values()];
 }
 decision(accountId:string,market:string,direction:CoreDirection,barrier:number){
  const input=this.registry.coreMarkets().find(item=>item.symbol===market);
  return input?findCoreDecision(input,direction,barrier,this.lessons(accountId)):null;
 }
 /** All 40 forecasts for every market with usable ticks, on one snapshot. */
 allForecasts(accountId?:string):CoreForecast[]{
  const forecasts=rankCoreForecasts(this.registry.coreMarkets(),accountId?this.lessons(accountId):[],Date.now());
  this.forecasts.capture(forecasts);
  return forecasts;
 }
 /** Independent 10/20/30/50/60-tick readings for every market on the feed. */
 analysis():Array<{symbol:string;analysis:CoreDigitAnalysis}>{
  return this.registry.coreMarkets().map(market=>({symbol:market.symbol,analysis:analyzeDigitWindows(market.recentTicks)}));
 }
 /** Comparing all 40 contracts plus their best-per-family picks. */
 board(accountId?:string):{forecasts:CoreForecast[];ranking:CoreForecastBoardSummary;calibration:ReturnType<CoreForecastBoard['summary']>;policy:typeof CORE_FORECAST_POLICY;analysis:Array<{symbol:string;analysis:CoreDigitAnalysis}>}{
  const forecasts=this.allForecasts(accountId);
  return {forecasts,ranking:rankCoreForecastBoard(forecasts),calibration:this.forecasts.summary(),policy:CORE_FORECAST_POLICY,analysis:this.analysis()};
 }
   /** A single forecast for a contract family, or null when data is unavailable. */
  forecast(accountId:string|undefined,market:string,kind:CoreForecastKind,barrier:number|null):CoreForecast|null{
  // Parity contracts have no barrier. Orders still carry 0 so the broker
  // proposal and the single-open guard keep one shape, so normalise here.
  const wanted=kind==='even'||kind==='odd'?null:barrier;
  return this.allForecasts(accountId).find(item=>item.market===market&&item.kind===kind&&item.barrier===wanted)??null;
 }
 /** Records a real settled digit so pending forecasts are scored, never fabricated. */
 settleDigit(market:string,digit:number):number{
  return this.forecasts.settle(market,digit);
 }
}
