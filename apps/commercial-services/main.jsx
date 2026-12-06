import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Shield} from 'lucide-react';
import Storefront from './Storefront.jsx';
import {SERVICE_PACKAGES} from './packages.jsx';
import './style.css';

const field = 'w-full rounded-lg border border-slate-600 bg-slate-950 p-3 text-white';
const button = 'rounded-lg bg-cyan-700 px-4 py-3 font-semibold text-white hover:bg-cyan-600 disabled:opacity-50';
const panel = 'rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-7 space-y-4';
const NEXT = {
  requested:['quote','Issue scope quote','Final scope and delivery terms'],
  quoted:['record_approval','Record written customer approval','Approval email or signed quote reference'],
  approved:['record_invoice','Record manual invoice','Verified invoice number or reference'],
  invoiced:['verify_payment','Record verified settlement','Settlement reference and verified amount'],
  paid:['start','Start fulfillment','Work start note'],
  fulfilling:['verify_delivery','Verify acceptance criteria','Evidence for each acceptance criterion'],
  verified:['deliver','Record delivery','Delivery reference and recipient confirmation when available']
};

async function api(resource, body) {
  const response = await fetch('/api/commercial?resource=' + resource, {
    ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}),
    credentials:'same-origin'
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Service unavailable.'),{status:response.status});
  return data;
}

function FormField({label, name, type='text', maxLength, required=true}) {
  return <label className="block space-y-1"><span>{label}</span>
    <input className={field} name={name} type={type} maxLength={maxLength} required={required}/></label>;
}

function Intake({sku,setSku,section}) {
  const [message,setMessage]=useState('');
  const [pending,setPending]=useState(false);
  const request=useRef(crypto.randomUUID());
  async function submit(event) {
    event.preventDefault();
    const form=event.currentTarget;
    const values=new FormData(form);
    setPending(true);
    setMessage('');
    try {
      const {reference}=await api('intake',{...Object.fromEntries(values),id:request.current,confirm:values.has('confirm')});
      form.reset();
      request.current=crypto.randomUUID();
      setMessage('Request saved. Reference ' + reference + '. We will review the scope before issuing a quote.');
    } catch(error) { setMessage(error.message); }
    finally {setPending(false);}
  }
  return <section ref={section} id="intake" className={panel}>
    <h2 className="text-xl font-bold">Request a scope quote</h2>
    <p className="text-slate-300">Describe the work and share public evidence if available. Keep credentials and private documents out of this form.</p>
    <form className="space-y-4" onSubmit={submit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Business name" name="business" maxLength={160}/>
        <FormField label="Contact name" name="name" maxLength={120}/>
        <FormField label="Contact email" name="email" type="email" maxLength={254}/>
        <FormField label="Website or public evidence reference" name="target" maxLength={500} required={false}/>
      </div>
      <div className="space-y-1"><label className="block" htmlFor="intake-service">Service</label>
        <select className={field} id="intake-service" name="sku" value={sku} onChange={e=>setSku(e.target.value)}>
          {SERVICE_PACKAGES.map(item=><option key={item.sku} value={item.sku}>{item.name} · ${item.price}</option>)}
        </select></div>
      <label className="block space-y-1"><span>Requested scope</span><textarea className={field} name="scope" rows="5" minLength={10} maxLength={3000} required/></label>
      <label className="flex gap-2"><input type="checkbox" name="confirm" required/>I can authorize the requested work and understand the listed exclusions. Payment is arranged by manual invoice after written quote approval.</label>
      <button type="submit" className={button} disabled={pending}>{pending ? 'Saving…' : 'Submit quote request'}</button>
    </form>
    <p role="status" className="break-all">{message}</p>
  </section>;
}

function Samples({pkg,close}) {
  const dialog=useRef(null);
  useEffect(()=>{dialog.current.showModal();},[]);
  return <dialog ref={dialog} onCancel={close} className="m-auto w-[min(92vw,40rem)] rounded-xl bg-slate-900 text-white backdrop:bg-black/70">
    <div className={panel}>
      <p className="font-semibold text-amber-300">Illustrative sample</p>
      <h2 className="text-xl font-bold">{pkg.name} report format</h2>
      <p>These example checks show what a report can contain. Outcomes depend on observed evidence from the engagement.</p>
      <ul className="list-disc space-y-2 pl-6">{pkg.sampleDeliverable.evidenceRows.map(row=><li key={row.check}>{row.check}</li>)}</ul>
      <button className={button} onClick={close} autoFocus>Close sample</button>
    </div>
  </dialog>;
}

function Order({order,save,pending}) {
  const [action,label,detailLabel]=NEXT[order.state] || [];
  const pkg=SERVICE_PACKAGES.find(item=>item.sku===order.sku);
  return <article className={panel}>
    <h3 className="text-lg font-bold break-words">{order.intake.business}</h3>
    <p>{pkg?.name} · {order.state}</p>
    <p className="break-all font-mono text-xs">{order.id}</p>
    <p className="break-words">{order.intake.name} · {order.intake.email}</p>
    <p className="whitespace-pre-wrap break-words">{order.intake.scope}</p>
    {order.intake.target && <p className="break-all">Customer-supplied reference: {order.intake.target}</p>}
    {order.quote && <section><h4 className="font-bold">Written quote · ${(order.quote.amount_cents/100).toFixed(2)}</h4><p className="whitespace-pre-wrap break-words">{order.quote.scope}</p></section>}
    {order.state==='fulfilling' && <ul className="list-disc pl-5">{pkg?.acceptanceCriteria.map(item=><li key={item}>{item}</li>)}</ul>}
    {action && <form key={order.version} className="space-y-3" onSubmit={event=>{
      event.preventDefault();
      save({id:order.id,version:order.version,action,detail:new FormData(event.currentTarget).get('detail')});
    }}>
      <label className="block">{detailLabel}<textarea name="detail" className={field} required minLength={5} maxLength={2000}/></label>
      <button className={button} disabled={pending}>{label}</button>
    </form>}
    <details><summary>Fulfillment history</summary><ol className="space-y-2">{order.history.map((entry,index)=>
      <li key={index} className="break-words"><time>{entry.at}</time> · {entry.state}{entry.detail && <p>{entry.detail}</p>}</li>
    )}</ol></details>
  </article>;
}

function Operator() {
  const [orders,setOrders]=useState(null);
  const [status,setStatus]=useState('');
  const [pending,setPending]=useState(false);
  async function load() {
    const result=await api('orders');
    setOrders(result.orders);
  }
  useEffect(()=>{load().catch(error=>{if(error.status!==401)setStatus(error.message);});},[]);
  async function run(operation) {
    setPending(true);
    setStatus('');
    try {await operation();}
    catch(error) {
      if ([401,403].includes(error.status)) setOrders(null);
      setStatus(error.message);
    } finally {setPending(false);}
  }
  return <main className="mx-auto max-w-5xl p-4 sm:p-8 space-y-5">
    <h1 className="text-2xl font-bold">Private fulfillment console</h1>
    <p role="status">{status}</p>
    {orders===null ? <form className={panel} onSubmit={event=>{
      event.preventDefault();
      const fields=Object.fromEntries(new FormData(event.currentTarget));
      event.currentTarget.reset();
      run(async()=>{await api('session',fields);await load();});
    }}>
      <FormField label="Operator email" name="email" type="email" maxLength={254}/>
      <FormField label="Password" name="password" type="password" maxLength={512}/>
      <button className={button} disabled={pending}>Sign in</button>
    </form> : <>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={pending} onClick={()=>run(load)}>Refresh orders</button>
        <button className={button} disabled={pending} onClick={()=>run(async()=>{await api('session',{action:'logout'});setOrders(null);})}>Sign out</button>
      </div>
      {orders.length===0 && <p className={panel}>No commercial orders yet.</p>}
      {orders.map(order=><Order key={order.id} order={order} pending={pending} save={body=>run(async()=>{
        await api('orders',body);await load();
      })}/>)}
    </>}
  </main>;
}

function App() {
  const [sku,setSku]=useState(SERVICE_PACKAGES[0].sku);
  const [sample,setSample]=useState(null);
  const section=useRef(null);
  const operator=new URLSearchParams(location.search).get('view')==='operator';
  return <>
    <p className="bg-amber-950 px-4 py-2 text-sm text-amber-200">Protected staging preview · Manual invoicing only</p>
    <header className="border-b border-slate-800 bg-slate-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 p-4 sm:px-6">
        <a className="flex items-center gap-3 font-bold" href="/"><Shield className="size-6 text-cyan-400"/> OCALA ASSET SECURITY</a>
        <a className="text-cyan-300 underline" href={operator?'/':'/?view=operator'}>{operator?'Storefront':'Operator sign-in'}</a>
      </div>
    </header>
    {operator ? <Operator/> : <Storefront onSelect={value=>{
      setSku(value);section.current.scrollIntoView({block:'start'});
    }} onSample={setSample}><Intake sku={sku} setSku={setSku} section={section}/></Storefront>}
    {sample && <Samples pkg={sample} close={()=>setSample(null)}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
