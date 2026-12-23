"use client";
import { LayoutDashboard, Shield, Search, ChevronRight, Menu, X, LogOut, RefreshCw } from "@/design-system/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import {money} from "@/lib/merchant/analytics";
import { BrandLine, Profile, Panel } from "@/components/workspace";

import { ownerInvitationsEnabled } from "@/lib/company-claim";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  Building2, 
  Plus, 
  Settings, 
  Eye, 
  BarChart3, 
  DollarSign,
  Activity,
  FileText,
  CreditCard,
  Trash2,
  ArrowLeft,
  Mail
} from "@/design-system/icons";
import { Spinner } from "@/components/ui/spinner";
import { WalletManagement } from "@/components/wallet-management";
import { EmailManager } from "@/components/email-manager";

const overviewOnly = true;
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

interface DashboardStats {
  totalCompanies: number;
  activeCompanies: number;
  totalInvoices: number;
  totalRevenue: number;
  recentActivity: Array<{
    id: string;
    company: string;
    action: string;
    timestamp: string;
  }>;
}

interface ContactInterest {
  id: string;
  email: string;
  phone: string;
  createdAt: string;
  status: string;
}

interface GlobalSettings {
  feeRecipient?: string;
}

export default function MasterAdminPage() {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable,setUnavailable]=useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [contactInterests, setContactInterests] = useState<ContactInterest[]>([]);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showSettingsDialog, setShowSettingsDialog] = useState(false);
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings>({});
  const [invite, setInvite] = useState("");
  const [copied, setCopied] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [newCompany, setNewCompany] = useState({
    name: '',
    slug: '',
    description: ''
  });
  const [creating, setCreating] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [companyToDelete, setCompanyToDelete] = useState<Company | null>(null);
  const [activeTab, setActiveTab] = useState<"dashboard" | "emails">("dashboard");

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

  async function loadGlobalSettings() {
    try {
      const res = await fetch('/api/admin/settings');
      if (res.ok) {
        const data = await res.json();
        setGlobalSettings(data);
      }
    } catch (error) {
      console.error('Failed to load global settings:', error);
    }
  }

  async function saveGlobalSettings() {
    setSavingSettings(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(globalSettings),
      });

      if (res.ok) {
        const updatedSettings = await res.json();
        setGlobalSettings(updatedSettings);
        setShowSettingsDialog(false);
        alert('Settings saved successfully!');
      } else {
        alert('Failed to save settings');
      }
    } catch (error) {
      console.error('Failed to save settings:', error);
      alert('Failed to save settings');
    } finally {
      setSavingSettings(false);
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
      if (!overviewOnly) void loadGlobalSettings();
      const companiesData = await companiesRes.json();
      setCompanies(companiesData);
      if (overviewOnly) return;

      // Load dashboard stats
      const statsRes = await fetch('/api/admin/stats');
      const statsData = await statsRes.json();
      setStats(statsData);

      // Load contact interests
      const interestsRes = await fetch('/api/admin/contact-interests');
      const interestsData = await interestsRes.json();
      setContactInterests(interestsData.interests || []);
    } catch {
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  async function inviteOwner(slug: string) {
    setIssuing(true);
    setCopied(false);
    try {
      const res = await fetch("/api/company-ownership", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "invite", slug }),
      });
      const data = await res.json();
      if (!res.ok) return alert(data.error);
      setInvite(window.location.origin + "/c/" + encodeURIComponent(slug) + "#owner=" + data.invitation);
    } catch {
      alert("Could not create the owner link. Retry from the company list.");
    } finally {
      setIssuing(false);
    }
  }

  async function createCompany() {
    if (!newCompany.name || !newCompany.slug) {
      setCreateError('Company name and slug are required');
      return;
    }
    
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch('/api/admin/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCompany)
      });
      
      const data = await res.json();
      
      if (res.ok) {
        setShowCreateDialog(false);
        setNewCompany({ name: '', slug: '', description: '' });
        setCreateError(null);
        if (ownerInvitationsEnabled) await inviteOwner(newCompany.slug);
        void loadDashboardData();
      } else {
        // Show error message to user
        setCreateError(data.error || 'Failed to create company');
      }
    } catch (error) {
      console.error('Failed to create company:', error);
      setCreateError('Failed to create company. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  async function deleteCompany() {
    if (!companyToDelete) return;
    
    setDeleting(companyToDelete.slug);
    try {
      const res = await fetch(`/api/admin/companies?slug=${companyToDelete.slug}`, {
        method: 'DELETE'
      });
      
      if (res.ok) {
        setShowDeleteDialog(false);
        setCompanyToDelete(null);
        loadDashboardData(); // Refresh data
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to delete company');
      }
    } catch (error) {
      console.error('Failed to delete company:', error);
      alert('Failed to delete company');
    } finally {
      setDeleting(null);
    }
  }

  async function deleteContactInterest(id: string) {
    if (!confirm('Are you sure you want to delete this contact?')) return;

    try {
      const res = await fetch('/api/admin/contact-interests', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id }),
      });

      if (res.ok) {
        setContactInterests(contactInterests.filter(c => c.id !== id));
      } else {
        alert('Failed to delete contact interest');
      }
    } catch (error) {
      console.error('Failed to delete contact interest:', error);
      alert('Failed to delete contact interest');
    }
  }

  function handleDeleteClick(company: Company) {
    setCompanyToDelete(company);
    setShowDeleteDialog(true);
  }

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

  if (overviewOnly) return <Directory companies={companies} reload={loadDashboardData}/>;

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b border-border bg-card">
        <div className="container mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => router.push('/')}
                className="mr-2"
              >
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <Button variant="ghost" size="sm" onClick={async () => {
                const res = await fetch("/api/admin/auth", { method: "DELETE" });
                if (res.ok) window.location.reload();
              }}>Sign out</Button>
              <Building2 className="h-8 w-8 text-primary" />
              <div>
                <h1 className="text-2xl font-bold">Master Admin Panel</h1>
                <p className="text-sm text-muted-foreground">Manage all companies and brands</p>
              </div>
            </div>
            <Dialog open={ownerInvitationsEnabled && !!invite} onOpenChange={open => { if (!open) setInvite(""); }}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Private owner invitation</DialogTitle>
                  <DialogDescription>
                    Send this link only to the verified company owner. The first wallet to sign with it
                    becomes the owner. It expires in 24 hours. Generating another link invalidates this one.
                  </DialogDescription>
                </DialogHeader>
                <Input readOnly aria-label="Owner invitation" value={invite} onFocus={event => event.target.select()} />
                <Button onClick={async () => {
                  try { await navigator.clipboard.writeText(invite); setCopied(true); }
                  catch { alert("Select and copy the link manually."); }
                }}>{copied ? "Copied" : "Copy owner link"}</Button>
              </DialogContent>
            </Dialog>
            <Dialog open={showCreateDialog} onOpenChange={(open) => {
              setShowCreateDialog(open);
              if (!open) {
                setCreateError(null);
              }
            }}>
              <DialogTrigger asChild>
                <Button>
                  <Plus className="h-4 w-4 mr-2" />
                  Add Company
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create New Company</DialogTitle>
                </DialogHeader>
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="name">Company Name</Label>
                    <Input
                      id="name"
                      value={newCompany.name}
                      onChange={(e) => setNewCompany({ ...newCompany, name: e.target.value })}
                      placeholder="e.g., Fruity Gold"
                    />
                  </div>
                  <div>
                    <Label htmlFor="slug">Company Slug</Label>
                    <Input
                      id="slug"
                      value={newCompany.slug}
                      onChange={(e) => setNewCompany({ ...newCompany, slug: e.target.value })}
                      placeholder="e.g., fruity-gold"
                    />
                  </div>
                  <div>
                    <Label htmlFor="description">Description</Label>
                    <Input
                      id="description"
                      value={newCompany.description}
                      onChange={(e) => setNewCompany({ ...newCompany, description: e.target.value })}
                      placeholder="Brief description of the company"
                    />
                  </div>
                  {createError && (
                    <div className="p-3 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-sm">
                      {createError}
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => {
                      setShowCreateDialog(false);
                      setCreateError(null);
                    }}>
                      Cancel
                    </Button>
                    <Button onClick={createCompany} disabled={creating}>
                      {creating ? <Spinner className="h-4 w-4 mr-2" /> : null}
                      Create Company
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            <Dialog open={showSettingsDialog} onOpenChange={(open) => {
              setShowSettingsDialog(open);
              if (open) {
                loadGlobalSettings();
              }
            }}>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <Settings className="h-4 w-4 mr-2" />
                  Global Settings
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Global Settings</DialogTitle>
                  <DialogDescription>
                    Configure global settings for the entire platform
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="fee-recipient">Zyra processing fee (3%)</Label>
                    <Input
                      id="fee-recipient"
                      value={globalSettings.feeRecipient || ''}
                      onChange={(e) => setGlobalSettings({ ...globalSettings, feeRecipient: e.target.value })}
                      placeholder="0x... (wallet address — used as reference / settlement)"
                      className="font-mono"
                    />
                    <p className="text-xs text-muted-foreground mt-2">
                      When this field is set, crypto invoice totals include a 3% processing fee. The customer pays once to the merchant wallet; the invoice shows the fee as a separate line. This address is not auto-paid on-chain — use it for your Zyra settlement process.
                    </p>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowSettingsDialog(false)}>
                      Cancel
                    </Button>
                    <Button onClick={saveGlobalSettings} disabled={savingSettings}>
                      {savingSettings ? <Spinner className="h-4 w-4 mr-2" /> : null}
                      Save Settings
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-6 py-8">
        {/* Tab Navigation */}
        <div className="flex gap-4 mb-8 border-b border-border/50">
          <Button
            variant={activeTab === "dashboard" ? "default" : "ghost"}
            onClick={() => setActiveTab("dashboard")}
            className="rounded-b-none"
          >
            Dashboard
          </Button>
          <Button
            variant={activeTab === "emails" ? "default" : "ghost"}
            onClick={() => setActiveTab("emails")}
            className="rounded-b-none"
          >
            <Mail className="h-4 w-4 mr-2" />
            Send Emails
          </Button>
        </div>

        {activeTab === "dashboard" ? (
          <>
        {/* Wallet Management */}
        <div className="mb-8">
          <WalletManagement />
        </div>

        {/* Stats Cards */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            {[...Array(4)].map((_, i) => (
              <Card key={i}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-4" />
                </CardHeader>
                <CardContent>
                  <Skeleton className="h-8 w-16 mb-2" />
                  <Skeleton className="h-3 w-32" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : stats && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Companies</CardTitle>
                <Building2 className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.totalCompanies}</div>
                <p className="text-xs text-muted-foreground">
                  {stats.activeCompanies} active
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Invoices</CardTitle>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.totalInvoices.toLocaleString()}</div>
                <p className="text-xs text-muted-foreground">
                  Across all companies
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Revenue</CardTitle>
                <DollarSign className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">${stats.totalRevenue.toLocaleString()}</div>
                <p className="text-xs text-muted-foreground">
                  All payment methods
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Active Companies</CardTitle>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.activeCompanies}</div>
                <p className="text-xs text-muted-foreground">
                  {Math.round((stats.activeCompanies / stats.totalCompanies) * 100)}% of total
                </p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Companies Table */}
        <Card>
          <CardHeader>
            <CardTitle>Companies Overview</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Company</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Payment Methods</TableHead>
                  <TableHead>Invoices</TableHead>
                  <TableHead>Revenue</TableHead>
                  <TableHead>Last Activity</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <>
                    {[...Array(5)].map((_, i) => (
                      <TableRow key={i}>
                        <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                        <TableCell><Skeleton className="h-6 w-16" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-12" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-8" /></TableCell>
                      </TableRow>
                    ))}
                  </>
                ) : (
                  companies.map((company) => (
                    <TableRow key={company.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded bg-primary/10 flex items-center justify-center">
                          <Building2 className="h-4 w-4 text-primary" />
                        </div>
                        <div>
                          <div className="font-medium">{company.name}</div>
                          <div className="text-sm text-muted-foreground">{company.slug}</div>
                          {company.ownerVerified ? <span className="text-xs">Owner verified</span> : ownerInvitationsEnabled &&
                            <button type="button" disabled={issuing} className="text-xs underline"
                              onClick={() => void inviteOwner(company.slug)}>Invite owner</button>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={company.status === 'active' ? 'default' : 'secondary'}>
                        {company.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        {company.paymentMethods?.crypto && (
                          <Badge variant="outline" className="text-xs">
                            <CreditCard className="h-3 w-3 mr-1" />
                            Crypto
                          </Badge>
                        )}
                        {company.paymentMethods?.mobileMoney && (
                          <Badge variant="outline" className="text-xs">
                            <DollarSign className="h-3 w-3 mr-1" />
                            Mobile Money
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{company.totalInvoices?.toLocaleString() || 0}</TableCell>
                    <TableCell>${company.totalRevenue?.toLocaleString() || 0}</TableCell>
                    <TableCell>
                      {company.lastActivity ? new Date(company.lastActivity).toLocaleDateString() : 'Never'}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => router.push(`/admin/companies/${company.slug}`)}
                          title="View Analytics"
                        >
                          <BarChart3 className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => router.push(`/c/${company.slug}`)}
                          title="View Company"
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => router.push(`/admin/brands/${company.slug}`)}
                          title="Edit Settings"
                        >
                          <Settings className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDeleteClick(company)}
                          title="Delete Company"
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Delete Confirmation Dialog */}
        <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete Company</DialogTitle>
              <DialogDescription>
                Are you sure you want to delete <strong>{companyToDelete?.name}</strong>? 
                This action cannot be undone and will permanently delete:
                <ul className="list-disc list-inside mt-2 space-y-1">
                  <li>Company brand configuration</li>
                  <li>All company data and invoices</li>
                  <li>All associated files</li>
                </ul>
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setShowDeleteDialog(false);
                  setCompanyToDelete(null);
                }}
                disabled={!!deleting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={deleteCompany}
                disabled={!!deleting}
              >
                {deleting ? (
                  <>
                    <Spinner className="h-4 w-4 mr-2" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete Company
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Recent Activity */}
        {stats?.recentActivity && stats.recentActivity.length > 0 && (
          <Card className="mt-8">
            <CardHeader>
              <CardTitle>Recent Activity</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {stats.recentActivity.map((activity) => (
                  <div key={activity.id} className="flex items-center gap-3 p-3 rounded border">
                    <Activity className="h-4 w-4 text-muted-foreground" />
                    <div className="flex-1">
                      <div className="text-sm">
                        <span className="font-medium">{activity.company}</span> {activity.action}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(activity.timestamp).toLocaleString()}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Contact Interests */}
        {loading ? (
          <Card className="mt-8">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Skeleton className="h-5 w-5" />
                <Skeleton className="h-6 w-40" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border border-border/50 overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableHead>Email</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...Array(3)].map((_, i) => (
                      <TableRow key={i}>
                        <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                        <TableCell><Skeleton className="h-6 w-16" /></TableCell>
                        <TableCell><Skeleton className="h-4 w-8" /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        ) : contactInterests.length > 0 ? (
          <Card className="mt-8">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Mail className="h-5 w-5 text-primary" />
                  <CardTitle>Contact Interests ({contactInterests.length})</CardTitle>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border border-border/50 overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableHead>Email</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {contactInterests.map((interest) => (
                      <TableRow key={interest.id}>
                        <TableCell className="font-medium">{interest.email}</TableCell>
                        <TableCell>{interest.phone}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {new Date(interest.createdAt).toLocaleDateString()}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="capitalize">
                            {interest.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteContactInterest(interest.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        ) : null}
          </>
        ) : (
          <EmailManager contacts={contactInterests} />
        )}
      </main>
    </div>
  );
}

function Directory({companies,reload}:{companies:Company[];reload:()=>void}){
 const [tab,setTab]=useState("Overview"),[query,setQuery]=useState(""),[menu,setMenu]=useState(false);
 const [sort,setSort]=useState("name"),[selected,setSelected]=useState<Company>();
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
 <div className="work-identity"><div><p>Test businesses · Administration</p><h1>{tab}</h1></div></div>
 {tab==="Overview"&&<div className="insight-cards">
 <article className="work-card"><span>Businesses</span><strong>{companies.length}</strong><small>{review.length} awaiting ownership review</small></article>
 <article className="work-card"><span>Confirmed receipts</span><strong>{money(total,"GHS")}</strong><small>Ghana cedis only</small></article>
 <article className="work-card"><span>Invoices</span><strong>{companies.reduce((s,c)=>s+(c.totalInvoices??0),0)}</strong><small>All payment methods</small></article>
 </div>}
 <section>
 <div className="daily-strip"><label className="stock-search"><Search size={17}/><Input type="search" aria-label="Find a business" placeholder="Search name or handle" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <label><select aria-label="Sort businesses" value={sort} onChange={e=>setSort(e.target.value)}><option value="name">Business name</option><option value="paid">Most paid invoices</option><option value="date">Recently registered</option></select></label></div>
 <div className="work-card"><h2>{tab==="Ownership review"?"Needs review":"Business directory"} · {rows.length}</h2>
 {!rows.length&&<p className="daily-empty">{query?"No matching businesses.":tab==="Ownership review"?"No outstanding ownership checks.":"No registered businesses yet."}</p>}
 {rows.map(c=><div key={c.id} className="management-row">
 <div className="work-identity"><Profile name={c.name}/><div><strong>{c.name}</strong><small>{c.slug}</small></div></div>
 <div><small>Receipts</small>GH₵{c.ghs}</div>
 <div><small>Invoices</small>{c.totalInvoices}</div>
 <div><small>Ownership</small>{c.ownerVerified===false?"Needs review":c.ownership}</div>
 <Button variant="outline" aria-label={"Review "+c.name} onClick={()=>setSelected(c)}>Review <ChevronRight size={16}/></Button></div>)}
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
 <label>Manage business<select className="w-full rounded-md border p-2 bg-background" value={action} disabled={busy} onChange={e=>{setError("");setAction(e.target.value)}}>
 <option value="profile">Edit business profile</option>
 <option value="revokeSessions">Sign out all members</option>
 <option value="cancelInvites">Cancel pending invitations</option>
 </select></label>
 {action==="profile"?<>
 <label>Business name<Input name="name" defaultValue={company.name} required minLength={2} maxLength={80}/></label>
 <label>Category<Input name="category" defaultValue={company.category??""} required maxLength={60}/></label>
 </>:<label key={action}>{action==="revokeSessions"?"Everyone, including the owner, will need to sign in again.":"All unused invitations will expire immediately."} Type {company.slug} to confirm.<Input required autoComplete="off" name="confirmSlug" onChange={e=>e.target.setCustomValidity(e.target.value===company.slug?"":"Enter the exact business handle.")}/></label>}
 {error&&<p role="alert">{error}</p>}
 <Button disabled={busy}>{busy?"Saving…":action==="profile"?"Save profile":action==="revokeSessions"?"Confirm sign-out":"Confirm cancellation"}</Button>
 </form>
}
