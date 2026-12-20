"use client";
import { useState, useTransition, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { previewStockImport } from "@/app/admin/(dashboard)/products/import/actions";
import type { StockMigrationSummary } from "@/lib/stock-migration";

type Target={variantId:string;productName:string;variantName:string};
export function StockImportForm({targets,applyEnabled}:{targets:Target[];applyEnabled:boolean}){
  const [file,setFile]=useState<File|null>(null);
  const [summary,setSummary]=useState<StockMigrationSummary|null>(null);
  const [error,setError]=useState<string|null>(null);
  const [applied,setApplied]=useState(false);
  const [busy,start]=useTransition();
  const [confirmed,setConfirmed]=useState(false);
  const ref=useRef<HTMLInputElement>(null);
  function download(){
    const manifest={version:1,variants:targets.map(t=>({variantId:t.variantId,expectedCount:0,serials:[]}))};
    const url=URL.createObjectURL(new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="stock-manifest-template.json";a.click();URL.revokeObjectURL(url);
  }
  function submit(mode:"preview"|"apply"){
    if(!file||file.size>2_000_000||mode==="apply"&&(!confirmed||!summary||!applyEnabled))return;
    setError(null);
    start(async()=>{
      try{
        const result=await previewStockImport(await file.text(),mode);
        if(result.error){setError(result.error);setSummary(null);setConfirmed(false);return;}
        setSummary(result.summary);setApplied(mode==="apply");setConfirmed(false);
        if(mode==="apply"){setFile(null);if(ref.current)ref.current.value="";}
      }catch{setError("Request failed. Verify current stock before retrying.");setSummary(null);setConfirmed(false);}
    });
  }
  return <div className="space-y-5">
    <p className="text-sm text-muted-foreground">Download a template, match each variant, and enter only unsold serials with the exact expected count. Preview validates every row and rolls back all changes. Staging accepts only DUMMY- test serials. Never upload real keys to staging.</p>
    <Button variant="outline" onClick={download} disabled={!targets.length}>Download variant template</Button>
    <div className="rounded-lg border divide-y">{targets.map(t=><div key={t.variantId} className="p-3 space-y-1"><div className="font-medium">{t.productName} — {t.variantName}</div><div className="font-mono text-xs break-all text-muted-foreground">{t.variantId}</div></div>)}</div>
    <div className="space-y-2">
      <label htmlFor="stock-manifest" className="text-sm font-medium">JSON stock manifest (max 2 MB)</label>
      <Input ref={ref} id="stock-manifest" type="file" accept=".json,application/json" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setSummary(null);setError(null);setConfirmed(false);setApplied(false);}}/>
      <Button onClick={()=>submit("preview")} disabled={!file||file.size>2_000_000||busy}>{busy?"Checking…":"Preview import"}</Button>
      {file&&file.size>2_000_000&&<p role="alert" className="text-sm text-destructive">File exceeds 2 MB.</p>}
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
    {summary&&<div className="rounded-lg border p-4 space-y-2">
      <p className="font-semibold">{applied?"Imported":"Preview passed"}: {summary.total} keys</p>
      {!applied&&<p className="text-sm text-muted-foreground">No stock was saved.</p>}
      {summary.variants.map(v=><p key={v.variantId} className="text-sm">{targets.find(t=>t.variantId===v.variantId)?.variantName??v.variantId}: {v.count}</p>)}
      {!applied&&applyEnabled&&<><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I verified these keys are unsold and the previous storefront no longer sells this inventory.</label><Button onClick={()=>submit("apply")} disabled={busy||!confirmed}>Import all keys</Button></>}
    </div>}
    {!applyEnabled&&<p className="text-sm text-muted-foreground">Live import is locked until cutover. Preview is available.</p>}
  </div>;
}
