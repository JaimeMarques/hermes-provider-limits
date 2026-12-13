import type { ComponentType, ReactNode, Dispatch, SetStateAction } from 'react'

// Presentation boundary. The legacy SDK adapter owns auth, query lifetimes,
// localisation, provider-specific amounts and storage. No data fetching here.
type Direction = 'remaining' | 'used'
type View = 'overview' | 'focus' | 'customize'
type Scope = { connection: string | null, profile: string }
type Tools = { t(key: string, ...args: (string | number)[]): string, number: Intl.NumberFormat, dateTime: Intl.DateTimeFormat }
type Lane = { id: string, period_seconds?: number, group?: string, label?: string, used_percent?: number | string | null,
  unlimited?: boolean, rolling?: boolean, reset_at?: string, display?: { group?: unknown, label?: unknown } }
type FactValue = { label?: string, value?: unknown, unit_code?: string, headline?: boolean, scope?: string,
  unit?: string, currency_code?: string, decimal_places?: number, display?: {label?: {code?: string}} }
type Row = { id: string, name: string, account_key?: string, alias?: string, plan?: string, status: string,
  windows: Lane[], facts: FactValue[], accounts?: Row[], age_seconds?: number, limit_reached?: boolean,
  problem?: { code?: string }, error?: unknown }
type Prefs = {mode:'active'|'selected', selected:string[], style:'rings'|'bars', rings: Direction, bars: Direction,
  accounts:Record<string, { aliases?:Record<string,string> }> }
type Item = {provider:Row, tip:string}
type Context = Scope & { tools:Tools, ctx:unknown, providers:Row[], settings:Prefs, active:string|null,
  model:string, enabled:boolean, busy:boolean, refresh:()=>void, notices:ReactNode, meta:ReactNode,footer:string }
type Readout = { row:Row, lanes:Lane[], credit?:string|null, balances:string[] }
type Target = { id:string, key?:string }
declare const useState:<T>(initial:T)=>[T,Dispatch<SetStateAction<T>>]
declare const useEffect:(effect:()=>void|(()=>void), inputs:unknown[])=>void
declare const Codicon:ComponentType<{name:string}>
declare const StatusGaugeSettings:ComponentType<Context & {preview:ReactNode}>
declare const Select:ComponentType<{value:string,onValueChange:(next:string)=>void,children:ReactNode}>
declare const SelectTrigger:ComponentType<{className:string,children:ReactNode}>
declare const SelectValue:ComponentType<{children?:ReactNode}>
declare const SelectContent:ComponentType<{children:ReactNode}>
declare const SelectItem:ComponentType<{className:string,value:string,children:ReactNode}>
declare const GaugeFace:ComponentType<{item:Item,settings:Prefs,tools:Tools}>
declare const Provider:ComponentType<{provider:Row,ctx:unknown,tools:Tools,direction:Direction,dial:ReactNode}>
declare const UsageHistory:ComponentType<Scope & {ctx:unknown,provider:string,tools:Tools}>
declare function gaugeItems(rows:Row[], settings:Prefs, active:string|null, model:string, tools:Tools, now:number):Item[]
declare function accountOptions(raw:unknown):{aliases:Record<string,string>}
declare function accountRows(p:Row, opts:unknown, tools:Tools):Row[]
declare function selectProviderWindows(p:Row):{relevant:Lane[]}
declare function setGaugeSettings(c:Scope['connection'],p:string,delta:Partial<Prefs>):void
declare function displayText(desc:unknown,raw:unknown,tools:Tools,role:string):string
declare function localizedError(problem:unknown,error:unknown,tools:Tools):string
declare function numeric(value:unknown):number|null
declare function pct(value:number,tools:Tools):string
declare function compactDuration(seconds:number,tools:Tools):string
declare function creditText(f:FactValue,tools:Tools):string|null
declare function providerPlanText(row:Row,tools:Tools,fallback:string):string
declare function amount(value:unknown,unit:string|undefined,tools:Tools,code?:string,currency?:string,decimals?:number):string
declare const FIVE_HOURS:number, SEVEN_DAYS:number

function reportRows(p:Row, {settings,tools}:Context):Row[] {
  const options=accountOptions(settings.accounts[p.id])
  return accountRows(p,options,tools).map(row=>row.account_key && p.accounts?.length===1 && !options.aliases[row.account_key]
    ? {...row,alias:undefined} : row)
}

function readout(row:Row, tools:Tools):Readout {
  const facts=row.facts||[]
  const credit=row.id==='openai-codex' && facts.find(f=>f.unit_code==='codex_credit' || f.display?.label?.code==='fact.additionalCredits')
  const balances=facts.filter(f=>f!==credit && (f.headline || row.id==='venice') && numeric(f.value)!==null).map(f=>{
    const text=amount(f.value,f.unit,tools,f.unit_code,f.currency_code,f.decimal_places)
    return f.scope==='key'?tools.t('gauges.keyLimit',text):text
  })
  return {row, lanes:row.windows||[],credit:credit?creditText(credit,tools):null,balances}
}

function shownPercent(w:Lane, dir:Direction) {
  const used=numeric(w.used_percent)
  return used===null || w.unlimited ? null : dir==='used'?used:Math.max(0,100-used)
}
function laneTone(w:Lane) {
  const used=numeric(w.used_percent)??0
  return used>=100?'var(--ui-red)':used>=80?'var(--ui-orange,var(--ui-yellow))':w.period_seconds===FIVE_HOURS?'var(--ui-green)':'var(--ui-accent)'
}
function timedLabel(w:Lane,tools:Tools,short=false) {
  const end=Date.parse(w.reset_at||'')
  if(!Number.isFinite(end)) return short?'—':tools.t('statusBar.resetUnknown')
  const left=end-Date.now()
  if(left<=0) return tools.t('statusBar.resetPending')
  const time=compactDuration(left/1000,tools)
  if(w.rolling)return tools.t('statusBar.nextRefreshIn',time)
  return short?time:tools.t('statusBar.resetIn',time)
}

function ProviderMark({id}:{id:string}) {
  let icon:ReactNode
  switch (id) {
    case 'openai-codex': icon=<g><path d="M1.8 9.3 6.7 2.8h10.6l4.9 6.5v5.4l-4.9 6.5H6.7l-4.9-6.5z"/><path d="m7 8.6 3.6 3.4L7 15.4M13 15.4h4"/></g>; break
    case 'anthropic': icon=<g>{Array.from({length:13},(_,k)=><path key={k} d={`M12 12L${11.5+(k%3)*.47} ${k%3===0?1.1:2}`} strokeWidth={k%2?2.6:2.2} transform={'rotate('+k*360/13+' 12 12)'}/>)}</g>; break
    case 'antigravity-subscription-directsdk': icon=<path fill="currentColor" stroke="none" d="M12 0Q13.3 10.7 24 12Q13.3 13.3 12 24Q10.7 13.3 0 12Q10.7 10.7 12 0"/>; break
    case 'copilot': icon=<g><path d="M4 11v6q8 6 16 0v-6M4 12 2 13v3l2 1M20 12l2 1v3l-2 1M8.6 14.3v1.3M15.5 14.3v1.3"/><rect x="3.6" y="4.2" width="8.1" height="6.3" rx="2.6"/><rect x="12.3" y="4.2" width="8.1" height="6.3" rx="2.6"/></g>; break
    case 'openrouter': icon=<path strokeWidth="2.3" d="M2 12h3C11 12 12 5 17 5h4m-3-3 3 3-3 3M5 12C11 12 12 19 17 19h4m-3-3 3 3-3 3"/>; break
    case 'venice': icon=<g strokeWidth="2.6"><path d="m2 5 9 15L21 4M8 4l3.4 6 3.5-6"/></g>; break
    case 'zai': icon=<path strokeWidth="2.5" d="M3 5h17L4 19h17M2 10h9M13 14h9"/>; break
    case 'google-ai-ultra': icon=<g strokeWidth="3"><path d="M19 5a10 10 0 1 0 2 7h-9"/></g>; break
    default: icon=<path d="M3 18V9m6 9V5m6 13V2m6 16V7"/>
  }
  return <svg className="pl-brand" data-brand={id} width={22} height={22} aria-hidden="true" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round">{icon}</svg>
}

function DirectionPicker({dir, change, tools}:{dir:Direction,change:(next:Direction)=>void,tools:Tools}) {
  return <div className="pl-options" role="group" aria-label={tools.t('usage.direction')}>
    {(['remaining','used'] as const).map(d=><button key={d} type="button" data-direction={d} aria-pressed={dir===d}
      onClick={()=>change(d)}>{tools.t(d==='used'?'gauges.used':'gauges.remainingLabel')}</button>)}
  </div>
}

function SummaryLane({w,dir,tools,caption}:{w:Lane,dir:Direction,tools:Tools,caption:string}) {
  const value=shownPercent(w,dir)
  const text=w.unlimited?tools.t('quota.unlimited'):value===null?'—':pct(value,tools)
  const end=Date.parse(w.reset_at||'')
  const hint=[caption,timedLabel(w,tools),Number.isFinite(end)&&tools.dateTime.format(end)].filter(Boolean).join(' · ')
  return <span className="pl-reading" title={hint}>
    <span className="pl-sr">{caption}</span>
    <span className="pl-pair"><strong>{text}</strong><small>{timedLabel(w,tools,true)}</small></span>
    {value!==null&&<span className="pl-stripe" role="meter" aria-label={caption} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.min(100,Math.max(0,value))} aria-valuetext={tools.t(dir==='used'?'statusBar.used':'gauges.remaining',text)}>
      <i style={{width:Math.min(100,Math.max(0,value))+'%',background:laneTone(w)}}/></span>}
  </span>
}

// Show all distinct scopes. Never sum lanes or pick the healthiest account.
function OverviewRow({entry,tools,dir,open}:{entry:Readout,tools:Tools,dir:Direction,open:(target:Target)=>void}) {
  const {row:p,lanes,credit,balances}=entry, {t}=tools
  const title=[p.alias,providerPlanText(p,tools,'')].filter(Boolean).join(' · ')
  const stale=p.status==='stale'
  const primary=selectProviderWindows(p).relevant.filter(w=>!w.id?.startsWith('weekly_scoped_'))
  const pairs=[FIVE_HOURS,SEVEN_DAYS].map(seconds=>{
    const matches=primary.filter(w=>w.period_seconds===seconds)
    return matches.length===1?matches[0]:null
  })
  const extras=lanes.filter(w=>!pairs.includes(w))
  const problem=p.problem||p.error?localizedError(p.problem,p.error,tools):null
  return <button className="pl-summary" type="button" data-open-provider={p.id} onClick={()=>open({id:p.id,key:p.account_key})}>
    <span className="pl-who"><ProviderMark id={p.id}/><span><b>{p.name}</b>{title&&<small>{title}</small>}
      {stale&&<small>{t('statusBar.freshness.stale')}{p.age_seconds!=null&&' · '+compactDuration(p.age_seconds,tools)}</small>}
      {p.limit_reached&&p.status==='ok'&&<small className="pl-limit">{t('gauges.exhausted')}</small>}</span></span>
    {lanes.length>0&&pairs.some(Boolean)&&pairs.map((w,i)=>w?
      <SummaryLane w={w} key={i} tools={tools} dir={dir} caption={t(i?'statusBar.weekly':'statusBar.fiveHour')}/>:
      <span className="pl-absent" key={i}>—</span>)}
    {extras.map((w,i)=><span className="pl-extra" key={i}>
      <span>{[displayText(w.display?.group,w.group,tools,'group'),displayText(w.display?.label,w.label,tools,'window')]
        .filter(v=>v&&v!=='—').join(' · ')}</span>
      <SummaryLane w={w} tools={tools} dir={dir} caption={displayText(w.display?.label,w.label,tools,'window')}/>
    </span>)}
    {!lanes.length&&!balances.length&&!credit&&<span className="pl-no-reading">{t('gauges.unknown')}{problem&&' · '+problem}</span>}
    <span className="pl-sum-amount">{credit?<span><strong>{credit}</strong><small>{t('usage.creditUnit')}</small></span>:
      balances.length?balances.map((value,i)=><strong key={i}>{value}</strong>):lanes.length?'—':null}</span>
    <span className="pl-arrow"><Codicon name="chevron-right"/></span>
  </button>
}

function Overview({context,dir,open,picker}:{context:Context,dir:Direction,open:(v:Target)=>void,picker:ReactNode}) {
  const {providers,tools}=context
  const rows=providers.flatMap(p=>reportRows(p,context)).map(p=>readout(p,tools))
  const sections=[['plans',rows.filter(r=>r.lanes.length)],['balances',rows.filter(r=>!r.lanes.length&&(r.credit||r.balances.length))],
    ['other',rows.filter(r=>!r.lanes.length&&!r.credit&&!r.balances.length)]] as const
  return <section className="pl-overview" aria-label={tools.t('usage.overview')}>
    {sections.map(([kind,list])=>list.length>0&&<section className="pl-cluster" data-kind={kind} key={kind}>
      <div className="pl-pair"><h2>{tools.t('usage.'+kind)}</h2>{kind==='plans'&&picker}</div>
      {kind==='plans'&&<div className="pl-columns"><span>{tools.t('usage.provider')}</span><span>{tools.t('statusBar.fiveHour')}</span>
        <span>{tools.t('statusBar.weekly')}</span><span>{tools.t('usage.credits')}</span></div>}
      {list.map(entry=><OverviewRow key={entry.row.id+':'+(entry.row.account_key||'')} entry={entry} tools={tools} dir={dir} open={open}/>)}
    </section>)}
    {sections[0][1].length>0&&<p className="pl-hint"><Codicon name="clock"/>{tools.t('usage.legend')}</p>}
  </section>
}

function Dial({p,dir}:{p:Row,dir:Direction}) {
  const lanes=p.windows.filter(w=>shownPercent(w,dir)!==null).slice(0,2)
  if(!lanes.length)return null
  return <div className="pl-dial" aria-hidden="true">
    <svg viewBox="0 0 180 180">
      {Array.from({length:60},(_,i)=><path key={i} d={i%5?'M90 3v3':'M90 3v6'} stroke="var(--ui-stroke-primary)" transform={`rotate(${6*i} 90 90)`}/>)}
      {lanes.map((w,i)=>{
        const value=Math.min(100,Math.max(0,shownPercent(w,dir)??0))
        return <g key={i} fill="none" strokeWidth={10} transform="rotate(-90 90 90)">
          <circle cx={90} cy={90} r={72-i*16} stroke="var(--ui-bg-quaternary)"/>
          <circle cx={90} cy={90} r={72-i*16} stroke={laneTone(w)} pathLength={100} strokeDasharray={`${value} 100`}
            strokeLinecap="round" opacity={value?1:0}/>
        </g>
      })}
    </svg><ProviderMark id={p.id}/>
  </div>
}

function Focus({context,target,open,picker,dir}:{context:Context,target:Target,open:(v:Target)=>void,picker:ReactNode,dir:Direction}) {
  const {providers,tools,ctx,connection,profile,settings}=context
  const p=providers.find(row=>row.id===target.id)
  if(!p)return null
  const accounts=reportRows(p,context)
  const selected=target.key?accounts.find(row=>row.account_key===target.key):accounts[0]
  const pinned=settings.selected.includes(p.id)
  const pin=()=>setGaugeSettings(connection,profile,{selected:pinned?settings.selected.filter(id=>id!==p.id):[...settings.selected,p.id]})
  return <div className="pl-workspace">
    {providers.length>1&&<div className="pl-provider-select">
      <Select value={p.id} onValueChange={id=>{
        const next=providers.find(row=>row.id===id)
        if(next)open({id:next.id,key:reportRows(next,context)[0]?.account_key})
      }}>
        <SelectTrigger className="pl-select-trigger" aria-label={tools.t('page.providersAria')}><SelectValue/></SelectTrigger>
        <SelectContent>{providers.map(row=><SelectItem className="pl-select-item" key={row.id} value={row.id}>{row.name}</SelectItem>)}</SelectContent>
      </Select>
    </div>}
    <nav className="pl-rail" aria-label={tools.t('page.providersAria')}>
      {providers.map(row=><button type="button" key={row.id} aria-pressed={row.id===p.id}
        onClick={()=>open({id:row.id,key:reportRows(row,context)[0]?.account_key})}><ProviderMark id={row.id}/>{row.name}</button>)}
    </nav>
    <div className="pl-detail">
      <div className="pl-pair"><div className="pl-accounts-tabs">
        {(accounts.length>1||!selected)&&accounts.map(row=><button type="button" data-account-key={row.account_key} key={row.account_key}
          aria-pressed={row.account_key===selected?.account_key} onClick={()=>open({id:p.id,key:row.account_key})}>{row.alias}</button>)}
        <button type="button" className="pl-pin" aria-pressed={pinned} onClick={pin}
          aria-label={tools.t('usage.pin',p.name)} title={tools.t('usage.pin',p.name)}><Codicon name={pinned?'pinned':'pin'}/></button>
      </div>{!!selected?.windows.length&&picker}</div>
      {selected?<Provider provider={selected.alias?{...selected,name:p.name+' · '+selected.alias}:selected} ctx={ctx} tools={tools}
        direction={dir} dial={<Dial p={selected} dir={dir}/>}/>:<p role="status">{tools.t('usage.removed')}</p>}
      {accounts.length>1&&<p className="pl-hint">{tools.t('usage.historyScope')}</p>}
      <UsageHistory key={p.id} ctx={ctx} provider={p.id} connection={connection} profile={profile} tools={tools}/>
    </div>
  </div>
}

function Preview({context:c}:{context:Context}) {
  const {providers,settings,tools,active,model,enabled}=c
  const items=enabled?gaugeItems(providers,settings,active,settings.mode==='active'?model:'',tools,Date.now()):[]
  return <div className="pl-preview" aria-live="polite">
    {items.length===0?tools.t(!enabled?'usage.off':settings.mode==='active'?'usage.noActive':'usage.empty'):
      items.map(item=><span className="pl-status-chip" key={item.provider.id+':'+(item.provider.account_key||'')} title={item.tip}>
        <GaugeFace item={item} tools={tools} settings={settings}/></span>)}
  </div>
}

export function UsageScreen(c:Context) {
  const {tools,providers,busy,refresh}=c, {t}=tools
  const [view,setView]=useState<View>('overview')
  const [target,setTarget]=useState<Target|null>(null)
  const [dir,setDir]=useState<Direction>('remaining')
  const [page,setPage]=useState<HTMLDivElement|null>(null)
  const focus=target&&providers.some(p=>p.id===target.id)?target:null
  const editing=view==='customize'
  const open=(next:Target)=>{setTarget(next);setView('focus')}
  const back=()=>{setView('overview');setTarget(null)}
  useEffect(()=>{
    if(page){page.scrollTop=0;page.querySelector<HTMLElement>('h1')?.focus({preventScroll:true})}
  },[view,target?.id])
  const picker=<DirectionPicker tools={tools} dir={dir} change={setDir}/>
  return <div className="pl-page" ref={setPage}><div className="pl-content">
    <header className="pl-mast">
      {focus&&!editing&&<button className="pl-action" type="button" data-overview="" onClick={back}>
        <Codicon name="arrow-left"/>{t('usage.overview')}</button>}
      <h1 tabIndex={-1}>{t(editing?'statusBar.title':'meta.title')}</h1>
      <div className="pl-actions">
        {!editing&&<button type="button" className="pl-refresh" onClick={refresh} disabled={busy} aria-label={t('action.refresh')}>
          <Codicon name="refresh"/><span>{t(busy?'action.refreshing':'action.refresh')}</span></button>}
        {editing?<button type="button" className="pl-action" data-done="" onClick={()=>setView(focus?'focus':'overview')}><Codicon name="check"/>{t('usage.done')}</button>:
          <button type="button" className="pl-action" data-customize="" onClick={()=>setView('customize')}><Codicon name="settings-gear"/>{t('usage.customize')}</button>}
      </div>
    </header>
    {c.meta}{c.notices}
    {editing?<StatusGaugeSettings {...c} preview={<Preview context={c}/>}/>:
      providers.length>0&&(focus?<Focus context={c} target={focus} open={open} dir={dir} picker={picker}/>:
        <Overview context={c} dir={dir} open={open} picker={picker}/>)}
    {!editing&&<footer className="pl-footer">{c.footer}</footer>}
  </div></div>
}
type Totals = { total_tokens:number, input_tokens:number, output_tokens:number, cache_read_tokens:number,
  cache_write_tokens:number, api_call_count?:number, calls?:number }
type Session = { session_id:string, title:string, title_missing?:boolean, source:string, models:Totals[], summary:Totals }
declare function modelName(row:Totals,tools:Tools):string
declare function costText(row:Totals,tools:Tools):string
declare const ModelTable:ComponentType<{rows:Totals[],tasks:boolean,tools:Tools}>

export function SessionLedger({sessions,tools}:{sessions:Session[],tools:Tools}) {
  const {t,number}=tools
  const peak=Math.max(1,...sessions.map(s=>s.summary.total_tokens))
  return <section className="pl-ledger" aria-label={t('history.aria.sessions')}>
    <div className="pl-pair"><span>{t('history.columns.sessionModels')}</span><span>{t('history.columns.tokens')}</span></div>
    {sessions.map(s=>{
      const row=s.summary
      const untitled=s.title_missing===true||(s.title_missing==null&&s.title==='Sessão sem título')
      const models=[...new Set(s.models.map(m=>modelName(m,tools)))]
      return <details key={s.session_id}>
        <summary>
          <Codicon name="chevron-right"/>
          <span>{untitled?t('history.untitledSession'):s.title}<small>{models.join(' · ')}</small></span>
          <span className="pl-relative" title={t('usage.relative')} aria-hidden="true"><i style={{width:100*row.total_tokens/peak+'%'}}/></span>
          <b>{number.format(row.total_tokens)}</b>
        </summary>
        <div className="pl-session-data">
          <span>{s.session_id} · {s.source}</span>
          <span>{t('history.inputOutput',number.format(row.input_tokens+row.cache_read_tokens+row.cache_write_tokens),number.format(row.output_tokens))}</span>
          <span>{t('history.columns.calls')}: {number.format(row.api_call_count??row.calls??0)}</span>
          <span>{t('history.columns.costUsd')}: {costText(row,tools)}</span>
          <span title={t('history.creditsTooltip')}>{t('history.columns.credits')}: {t('history.notRecorded')}</span>
        </div>
        <ModelTable rows={s.models} tasks={true} tools={tools}/>
        <p className="pl-note">{t('history.footnotes')}</p>
      </details>
    })}
  </section>
}
