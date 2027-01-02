import { useCallback, useEffect, useMemo, useState } from "react"
import {
  ExternalLink,
  Loader2,
  RefreshCw,
  Link2,
  AlertCircle,
  Package,
  Users,
  Search,
  UserCheck,
  Wrench,
  Layers,
  X,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card"
import { Button } from "./ui/button"
import { Badge } from "./ui/badge"
import { Input } from "./ui/input"
import { api, API_URL } from "../lib/api"

const HACKAVERSE_APP_URL = (() => {
  const configured = import.meta.env.VITE_HACKAVERSE_URL
  if (configured) return configured.replace(/\/+$/, "")
  return "https://hackaverse.blackholeinfiverse.com"
})()

const statusMeta = (status) => {
  switch (String(status || "").toLowerCase()) {
    case "completed":
    case "active":
      return {
        badge: "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30",
        dot: "bg-emerald-400",
      }
    case "in progress":
    case "beta":
      return {
        badge: "bg-sky-500/15 text-sky-400 border border-sky-500/30",
        dot: "bg-sky-400",
      }
    case "on hold":
    case "planned":
      return {
        badge: "bg-amber-500/15 text-amber-400 border border-amber-500/30",
        dot: "bg-amber-400",
      }
    case "cancelled":
    case "inactive":
      return {
        badge: "bg-rose-500/15 text-rose-400 border border-rose-500/30",
        dot: "bg-rose-400",
      }
    default:
      return {
        badge: "bg-muted text-muted-foreground border border-border",
        dot: "bg-muted-foreground",
      }
  }
}

const priorityBadge = (priority) => {
  switch (String(priority || "").toLowerCase()) {
    case "critical":
      return "bg-rose-500/15 text-rose-400 border border-rose-500/30"
    case "high":
      return "bg-amber-500/15 text-amber-400 border border-amber-500/30"
    case "medium":
      return "bg-sky-500/15 text-sky-400 border border-sky-500/30"
    default:
      return "bg-muted text-muted-foreground border border-border"
  }
}

/**
 * Production-ready HackaVerse Ecosystem & Internal Projects bridge inside
 * Niyantran's Admin Panel Projects section.
 */
export default function HackaverseProjectsPanel({ niyantranProjects = [], onProductsLoaded }) {
  const [activeTab, setActiveTab] = useState("products") // "products" | "projects"
  const [products, setProducts] = useState([])
  const [projects, setProjects] = useState([])
  const [tenantId, setTenantId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [productsError, setProductsError] = useState(null)
  const [projectsError, setProjectsError] = useState(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [onlyMissingBuildOwner, setOnlyMissingBuildOwner] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setProductsError(null)
    setProjectsError(null)

    const [prodRes, projRes] = await Promise.allSettled([
      api.hackaverse.getProducts(),
      api.hackaverse.getProjects(),
    ])

    if (prodRes.status === "fulfilled") {
      const list = Array.isArray(prodRes.value?.data) ? prodRes.value.data : []
      setProducts(list)
      if (typeof onProductsLoaded === "function") onProductsLoaded(list)
    } else {
      setProductsError(prodRes.reason?.message || "Failed to load HackaVerse products")
      setProducts([])
    }

    if (projRes.status === "fulfilled") {
      setProjects(Array.isArray(projRes.value?.data) ? projRes.value.data : [])
      setTenantId(projRes.value?.tenant_id || null)
    } else {
      setProjectsError(projRes.reason?.message || "Failed to load HackaVerse projects")
      setProjects([])
    }

    setLoading(false)
  }, [onProductsLoaded])

  useEffect(() => {
    load()
  }, [load])

  const linkedProjectCounts = useMemo(() => {
    return (niyantranProjects || []).reduce((acc, p) => {
      const key = String(p?.product_key || "").trim().toLowerCase()
      if (key) acc[key] = (acc[key] || 0) + 1
      return acc
    }, {})
  }, [niyantranProjects])

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category).filter(Boolean))
    return Array.from(set).sort()
  }, [products])

  const ownerStats = useMemo(() => {
    const total = products.length
    const withPO = products.filter((p) => Boolean(p.product_owner && p.product_owner.trim())).length
    const withBO = products.filter((p) => Boolean(p.build_owner && p.build_owner.trim())).length
    return { total, withPO, withBO, missingBO: total - withBO }
  }, [products])

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return products.filter((p) => {
      if (
        q &&
        !(
          String(p.name || "").toLowerCase().includes(q) ||
          String(p.key || "").toLowerCase().includes(q) ||
          String(p.description || "").toLowerCase().includes(q) ||
          String(p.product_owner || "").toLowerCase().includes(q) ||
          String(p.build_owner || "").toLowerCase().includes(q)
        )
      ) {
        return false
      }
      if (categoryFilter !== "all" && p.category !== categoryFilter) return false
      if (onlyMissingBuildOwner && p.build_owner && String(p.build_owner).trim()) return false
      return true
    })
  }, [products, searchQuery, categoryFilter, onlyMissingBuildOwner])

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return projects.filter((p) => {
      if (!q) return true
      return (
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.description || "").toLowerCase().includes(q) ||
        String(p.product_key || "").toLowerCase().includes(q)
      )
    })
  }, [projects, searchQuery])

  return (
    <Card className="border-border/70 bg-card/80 backdrop-blur-sm shadow-sm overflow-hidden">
      <CardHeader className="border-b border-border/60 bg-muted/20 pb-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/25 flex items-center justify-center text-primary shrink-0 mt-0.5">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-lg font-semibold flex items-center gap-2 flex-wrap">
                HackaVerse Ecosystem &amp; Projects
                {tenantId && (
                  <Badge variant="outline" className="font-mono text-[11px] font-normal">
                    {tenantId}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="mt-0.5">
                Live BHIV product directory, Product &amp; Build Owner mapping, and synced HackaVerse builds
              </CardDescription>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={load}
              disabled={loading}
              className="gap-1.5"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh
            </Button>
            <Button variant="outline" size="sm" asChild className="gap-1.5">
              <a
                href={`${HACKAVERSE_APP_URL}/admin/products`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Manage Products
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild className="gap-1.5">
              <a
                href={`${HACKAVERSE_APP_URL}/admin/projects`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open in HackaVerse
              </a>
            </Button>
          </div>
        </div>

        {/* Summary Pills + Tab Switcher */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1.5 rounded-xl bg-background/60 border border-border/60 p-1 w-fit">
            <button
              type="button"
              onClick={() => setActiveTab("products")}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeTab === "products"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              <span>Products &amp; Owners</span>
              <span className="px-1.5 py-0.5 rounded-md bg-black/15 text-[11px] tabular-nums">
                {products.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("projects")}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                activeTab === "projects"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>HackaVerse Projects</span>
              <span className="px-1.5 py-0.5 rounded-md bg-black/15 text-[11px] tabular-nums">
                {projects.length}
              </span>
            </button>
          </div>

          {activeTab === "products" && !loading && products.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-background/60 border border-border/60 text-muted-foreground">
                <UserCheck className="h-3.5 w-3.5 text-primary" />
                Product Owners: <strong className="text-foreground">{ownerStats.withPO}/{ownerStats.total}</strong>
              </span>
              <button
                type="button"
                onClick={() => setOnlyMissingBuildOwner((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                  onlyMissingBuildOwner
                    ? "bg-amber-500/15 border-amber-500/40 text-amber-400"
                    : "bg-background/60 border-border/60 text-muted-foreground hover:text-foreground"
                }`}
                title="Click to filter products with unassigned Build Owner"
              >
                <Wrench className="h-3.5 w-3.5 text-amber-400" />
                <span>
                  Build Owners: <strong className="text-foreground">{ownerStats.withBO}/{ownerStats.total}</strong>
                </span>
                {ownerStats.missingBO > 0 && (
                  <span className="text-amber-400 font-medium">
                    ({ownerStats.missingBO} unassigned)
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Search & Category Filter */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeTab === "products"
                  ? "Filter products, keys, or owners..."
                  : "Filter HackaVerse projects..."
              }
              className="h-9 pl-8 pr-8 text-xs bg-background/60"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {activeTab === "products" && categories.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                className={`px-2.5 py-1 rounded-lg text-xs transition-colors cursor-pointer border ${
                  categoryFilter === "all"
                    ? "bg-primary/15 text-primary border-primary/30 font-medium"
                    : "bg-background/40 text-muted-foreground border-border/60 hover:text-foreground"
                }`}
              >
                All
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1 rounded-lg text-xs transition-colors cursor-pointer border ${
                    categoryFilter === cat
                      ? "bg-primary/15 text-primary border-primary/30 font-medium"
                      : "bg-background/40 text-muted-foreground border-border/60 hover:text-foreground"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="h-44 rounded-xl bg-muted/30 animate-pulse border border-border/40" />
            ))}
          </div>
        ) : activeTab === "products" ? (
          productsError ? (
            <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
              <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-medium text-destructive">HackaVerse products unavailable</p>
                <p className="text-muted-foreground break-words">{productsError}</p>
                <p className="text-xs text-muted-foreground">
                  Backend: {API_URL}/hackaverse/products — configure HACKAVERSE_BASE_URL on the Niyantran server.
                </p>
              </div>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="py-10 text-center text-muted-foreground text-sm">
              {products.length === 0
                ? "No products registered in HackaVerse yet."
                : "No products match your current search or filter."}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredProducts.map((product) => {
                const linkedCount = linkedProjectCounts[String(product.key || "").toLowerCase()] || 0
                const meta = statusMeta(product.status)
                return (
                  <div
                    key={product.key}
                    className="group flex flex-col justify-between gap-3 rounded-xl border border-border/60 bg-background/40 hover:bg-background/70 hover:border-primary/40 hover:-translate-y-0.5 transition-all duration-200 p-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                            <Layers className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-semibold text-foreground leading-tight truncate group-hover:text-primary transition-colors">
                              {product.name}
                            </h4>
                            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground border border-border/60">
                                {product.key}
                              </span>
                              {product.category && (
                                <span className="text-[11px] px-2 py-0.5 rounded-md bg-violet-500/10 text-violet-400 border border-violet-500/20">
                                  {product.category}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium capitalize shrink-0 ${meta.badge}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                          {product.status || "active"}
                        </span>
                      </div>

                      {product.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                          {product.description}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      <div className="rounded-lg bg-muted/30 border border-border/50 px-3 py-2 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground inline-flex items-center gap-1.5">
                            <UserCheck className="h-3.5 w-3.5 text-primary/80" />
                            Product Owner
                          </span>
                          <span className={product.product_owner ? "font-medium text-foreground" : "text-amber-400 font-medium"}>
                            {product.product_owner || "Unassigned"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground inline-flex items-center gap-1.5">
                            <Wrench className="h-3.5 w-3.5 text-sky-400/80" />
                            Build Owner
                          </span>
                          <span className={product.build_owner ? "font-medium text-foreground" : "text-amber-400 font-medium"}>
                            {product.build_owner || "Unassigned"}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/40 text-xs">
                        {product.url ? (
                          <a
                            href={product.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                          >
                            <span>Open app</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span />
                        )}
                        {linkedCount > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20 text-[11px] font-medium">
                            {linkedCount} linked {linkedCount === 1 ? "project" : "projects"}
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground/70">
                            No linked builds
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        ) : projectsError ? (
          <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium text-destructive">HackaVerse internal projects unavailable</p>
              <p className="text-muted-foreground break-words">{projectsError}</p>
              <p className="text-xs text-muted-foreground">
                Backend: {API_URL}/hackaverse/projects — configure HACKAVERSE_BASE_URL and HACKAVERSE_API_KEY on the Niyantran server.
              </p>
            </div>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="py-10 text-center text-muted-foreground text-sm">
            {projects.length === 0
              ? "No HackaVerse projects in this tenant yet."
              : "No HackaVerse projects match your search."}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredProjects.map((project) => {
              const id = project.project_id || project._id
              const meta = statusMeta(project.status)
              return (
                <div
                  key={id || project.name}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border/60 bg-background/40 hover:border-primary/40 transition-colors p-4"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-foreground truncate">{project.name}</span>
                      {project.product_key && (
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                          {project.product_key}
                        </span>
                      )}
                      {project.status && (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${meta.badge}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                          {project.status}
                        </span>
                      )}
                      {project.priority && (
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${priorityBadge(project.priority)}`}>
                          {project.priority}
                        </span>
                      )}
                      {project.source === "niyantran" && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] bg-violet-500/15 text-violet-400 border border-violet-500/30">
                          synced
                        </span>
                      )}
                    </div>
                    {project.description && (
                      <p className="text-xs text-muted-foreground line-clamp-2">{project.description}</p>
                    )}
                    {(project.start_date || project.end_date) && (
                      <p className="text-[11px] text-muted-foreground">
                        {project.start_date || "?"} → {project.end_date || "?"}
                      </p>
                    )}
                  </div>
                  {id && (
                    <Button variant="ghost" size="sm" asChild className="gap-1 shrink-0">
                      <a
                        href={`${HACKAVERSE_APP_URL}/app/internal-projects`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        View
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
