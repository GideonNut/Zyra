"use client";
import { SelectControl } from "@/design-system/select";
import { LayoutDashboard, Shield, Search, ChevronRight, Menu, X, LogOut, RefreshCw } from "@/design-system/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import {money} from "@/lib/merchant/analytics";
import { useOption } from "@/components/view-options";
import { BrandLine, Panel, Profile } from "@/components/workspace";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Building2 } from "@/design-system/icons";
import { Spinner } from "@/components/ui/spinner";
interface Company {
  category?:string;
  paid?: number;
  ghs?: string;
  products?: number;
  ownership?: string;
  legacyWallets?: number;
  stagingWallets?: number;
  ownerVerified: boolean;
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  lastActivity?: string;
  totalInvoices?: number;
  totalRevenue?: number;
  paymentMethods?: {
    crypto: boolean;
    mobileMoney: boolean;
  };
  whatsapp?: {
    enabled: boolean;
  };
  status: 'active' | 'inactive' | 'pending';
}
export default function MasterAdminPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable,setUnavailable]=useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);

    try {
      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });

      if (res.ok) {
        setIsAuthenticated(true);
        setPasswordInput("");
        setLoading(true);
        loadDashboardData();
      } else {
        setAuthError(res.status === 500 ? "Admin authentication is unavailable. Check the server configuration." : "Invalid password. Please try again.");
      }
    } catch (error) {
      console.error('Authentication error:', error);
      setAuthError('Authentication failed. Please try again.');
    }
  }

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    try {
      setUnavailable(false);
      const companiesRes = await fetch('/api/admin/companies');
      if (!companiesRes.ok) {
        if(companiesRes.status>=500)setUnavailable(true);
        setIsAuthenticated(false);
        return;
      }
      setIsAuthenticated(true);
      const companiesData = await companiesRes.json();
      setCompanies(companiesData);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  if (loading) return <div className="work work-loading" role="status" aria-label="Loading businesses"/>;
  if(unavailable)return <main className="work work-admin"><p role="alert">Business directory unavailable.</p><Button onClick={loadDashboardData}>Try again</Button></main>;
  if (!isAuthenticated) {
    return (
      <div className="work work-access">
        <BrandLine label="Superadmin" /><Card className="work-card w-full max-w-md">
          <CardHeader>
            <CardTitle className="text-2xl">Superadmin sign-in</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="password">Admin Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="Enter master admin password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  disabled={loading}
                  autoFocus
                />
              </div>
              {authError && (
                <div role="alert" className="text-sm text-destructive">{authError}</div>
              )}
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? <Spinner className="h-4 w-4 mr-2" /> : null}
                Access Admin Panel
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <Directory companies={companies} reload={loadDashboardData}/>;
}

function Directory({companies,reload}:{companies:Company[];reload:()=>void}){
 const [tab,setTab]=useOption("directory","Overview",["Businesses","Ownership review"]),[query,setQuery]=useState(""),[menu,setMenu]=useState(false);
 const [limit,setLimit]=useState(10),[sort,setSort]=useOption("directorySort","name",["paid","date"]),[selected,setSelected]=useState<Company>();
 const [failure,setFailure]=useState(false);
 const review=companies.filter(c=>c.ownerVerified===false);
 const rows=(tab==="Ownership review"?review:companies).filter(c=>(c.name+" "+c.slug).toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>sort==="paid"?(b.paid??0)-(a.paid??0):sort==="date"?(b.createdAt||"").localeCompare(a.createdAt||""):a.name.localeCompare(b.name));
 const total=companies.reduce((s,c)=>s+BigInt((c.ghs||"0.00").replace(".","")),BigInt(0));
 const navigate=(name:string)=>{setTab(name);setMenu(false);setQuery("");window.scrollTo(0,0)};
 return <div className="work work-home operator" data-sidebar="true" onKeyDown={e=>{if(e.key==="Escape")setMenu(false)}}>
 <header className="border-b border-border bg-card"><div className="flex items-center justify-between py-4"><div className="flex items-center gap-2"><button id="business-menu" aria-controls="business-sidebar" aria-expanded={menu} aria-label="Admin menu" onClick={()=>setMenu(!menu)}>{menu?<X/>:<Menu/>}</button><strong>Superadmin</strong></div>
 <div className="daily-controls"><ThemeToggle/><Button variant="outline" onClick={reload}><RefreshCw size={16}/>Refresh</Button></div></div></header>
 <aside id="business-sidebar" data-open={menu}><span className="work-logo" role="img" aria-label="Zyra"/>
 <nav className="work-actions" aria-label="Admin navigation">
 {Object.entries({"Overview":LayoutDashboard,"Businesses":Building2,"Ownership review":Shield}).map(([name,Icon])=><button key={name} aria-current={tab===name?"page":undefined} onClick={()=>navigate(name)}><Icon/>{name}</button>)}
 </nav>
 <div className="side-account"><Button variant="outline" onClick={async()=>{try{const res=await fetch("/api/admin/auth",{method:"DELETE"});if(!res.ok)throw Error();location.reload()}catch{setFailure(true)}}}><LogOut/>Sign out</Button>{failure&&<p role="alert">Sign out failed. Please retry.</p>}</div></aside>
 <main className="daily work-admin py-6">
 <div className="work-identity"><div><h1>{tab}</h1></div></div>
 {tab==="Overview"&&<div className="insight-cards">
 <article className="work-card"><span>Businesses</span><strong>{companies.length}</strong><small>{review.length} awaiting ownership review</small></article>
 <article className="work-card"><span>Confirmed receipts</span><strong data-wide={money(total,"GHS").length > 9}>{money(total,"GHS")}</strong><small>Ghana cedis only</small></article>
 <article className="work-card"><span>Invoices</span><strong>{companies.reduce((s,c)=>s+(c.totalInvoices??0),0)}</strong><small>All payment methods</small></article>
 </div>}
 <section>
 <div className="daily-strip"><label className="stock-search"><Search size={17}/><Input type="search" aria-label="Find a business" placeholder="Search name or handle" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <label><SelectControl aria-label="Sort businesses" value={sort} onChange={setSort} options={[{value:"name",label:"Business name"},{value:"paid",label:"Most paid invoices"},{value:"date",label:"Recently registered"}]} /></label></div>
 <div className="work-card"><h2>{tab==="Ownership review"?"Needs review":"Business directory"}</h2>
 {!rows.length&&<p className="daily-empty">{query?"No matching businesses.":tab==="Ownership review"?"No outstanding ownership checks.":"No registered businesses yet."}</p>}
 {rows.slice(0,limit).map(c=><div key={c.id} className="management-row">
 <div className="work-identity"><Profile name={c.name}/><div><strong>{c.name}</strong><small>{c.slug}</small></div></div>
 <div><small>Receipts</small>GH₵{c.ghs}</div>
 <div><small>Invoices</small>{c.totalInvoices}</div>
 <div><small>Ownership</small>{c.ownerVerified===false?"Needs review":c.ownership}</div>
 <Button variant="outline" aria-label={"Review "+c.name} onClick={()=>setSelected(c)}>Review <ChevronRight size={16}/></Button></div>)}
 {rows.length>limit&&<Button variant="outline" onClick={()=>setLimit(limit+10)}>Show more</Button>}
 </div></section>
 </main>
 <Panel open={!!selected} onOpenChange={open=>{if(!open)setSelected(undefined)}} title={selected?.name||"Business details"} hint={selected?.slug||"Business summary"}>
 {selected&&<div className="space-y-3">
 <BusinessAdmin key={selected.id} company={selected} saved={()=>{setSelected(undefined);reload()}}/>
 {Object.entries({"Ownership":selected.ownerVerified===false?"Needs review":selected.ownership,"Registered":selected.createdAt?.slice(0,10),"GHS receipts":"GH₵"+selected.ghs,"Paid GHS invoices":selected.paid,"All invoices":selected.totalInvoices,"Products":selected.products,"Legacy wallets":selected.legacyWallets,"Staging wallets":selected.stagingWallets,"Last GHS receipt":selected.lastActivity?.slice(0,10)}).map(([label,value])=><div className="work-status" key={label}><span>{label}</span><strong>{value??"—"}</strong></div>)}
 </div>}
 </Panel></div>
}

function BusinessAdmin({company,saved}:{company:Company;saved:()=>void}){
 const [action,setAction]=useState("profile");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 return <form className="work-inset grid gap-3" onSubmit={async e=>{
   e.preventDefault();
   const fields=Object.fromEntries(new FormData(e.currentTarget));
   setBusy(true);setError("");
   try{
     const response=await fetch("/api/admin/companies",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({...fields,id:company.id,action})});
     if(!response.ok){setError(response.status===401?"Sign in again.":response.status===409?"Check the business handle and refresh the directory.":"Could not save changes. Try again.");return}
     saved();
   }catch{setError("Connection lost. Refresh before retrying.")}
   finally{setBusy(false)}
 }}>
 <label>Manage business<SelectControl value={action} disabled={busy} onChange={value=>{setError("");setAction(value)}} options={[{value:"profile",label:"Edit business profile"},{value:"revokeSessions",label:"Sign out all members"},{value:"cancelInvites",label:"Cancel pending invitations"}]} /></label>
 {action==="profile"?<>
 <label>Business name<Input name="name" defaultValue={company.name} required minLength={2} maxLength={80}/></label>
 <label>Category<Input name="category" defaultValue={company.category??""} required maxLength={60}/></label>
 </>:<label key={action}>{action==="revokeSessions"?"Everyone, including the owner, will need to sign in again.":"All unused invitations will expire immediately."} Type {company.slug} to confirm.<Input required autoComplete="off" name="confirmSlug" onChange={e=>e.target.setCustomValidity(e.target.value===company.slug?"":"Enter the exact business handle.")}/></label>}
 {error&&<p role="alert">{error}</p>}
 <Button disabled={busy}>{busy?"Saving…":action==="profile"?"Save profile":action==="revokeSessions"?"Confirm sign-out":"Confirm cancellation"}</Button>
 </form>
}
