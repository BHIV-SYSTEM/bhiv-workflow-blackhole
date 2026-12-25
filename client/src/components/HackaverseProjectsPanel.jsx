import { useCallback, useEffect, useState } from "react"
import { ExternalLink, Loader2, RefreshCw, Link2, AlertCircle } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card"
import { Button } from "./ui/button"
import { Badge } from "./ui/badge"
import { api, API_URL } from "../lib/api"

const HACKAVERSE_APP_URL = (() => {
  const configured = import.meta.env.VITE_HACKAVERSE_URL
  if (configured) return configured.replace(/\/+$/, "")
  return "https://hackaverse.blackholeinfiverse.com"
})()

const statusColor = (status) => {
  switch (String(status || "").toLowerCase()) {
    case "completed":
      return "bg-green-100 text-green-700"
    case "in progress":
      return "bg-blue-100 text-blue-700"
    case "on hold":
      return "bg-yellow-100 text-yellow-700"
    case "cancelled":
      return "bg-red-100 text-red-700"
    default:
      return "bg-gray-100 text-gray-700"
  }
}

/**
 * Read-only view of the HackaVerse internal project register, shown next to
 * Niyantran's own Projects. Data is fetched by the Niyantran backend from
 * HackaVerse `GET /api/projects` (server-side API key, tenant_default); edits
 * still happen in HackaVerse.
 */
export default function HackaverseProjectsPanel() {
  const [projects, setProjects] = useState([])
  const [tenantId, setTenantId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.hackaverse.getProjects()
      setProjects(Array.isArray(res?.data) ? res.data : [])
      setTenantId(res?.tenant_id || null)
    } catch (err) {
      // fetchAPI throws an Error whose message carries the backend error.
      setError(err?.message || "Failed to load HackaVerse projects")
      setProjects([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <Link2 className="h-5 w-5 text-primary" />
              HackaVerse Projects
              {tenantId && (
                <Badge variant="outline" className="ml-1 font-normal">
                  {tenantId}
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Read-only register synced from HackaVerse Internal Projects
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading} className="gap-2">
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Refresh
            </Button>
            <Button variant="outline" size="sm" asChild className="gap-2">
              <a
                href={`${HACKAVERSE_APP_URL}/admin/products`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-4 w-4" />
                Products registry
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild className="gap-2">
              <a
                href={`${HACKAVERSE_APP_URL}/admin/projects`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-4 w-4" />
                Open in HackaVerse
              </a>
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading HackaVerse projects...
          </div>
        ) : error ? (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium text-destructive">
                HackaVerse integration unavailable
              </p>
              <p className="text-muted-foreground break-words">{error}</p>
              <p className="text-xs text-muted-foreground">
                Backend: {API_URL}/hackaverse/projects — configure
                HACKAVERSE_BASE_URL and HACKAVERSE_API_KEY on the Niyantran server.
              </p>
            </div>
          </div>
        ) : projects.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">
            No HackaVerse projects in this tenant yet.
          </div>
        ) : (
          <div className="divide-y rounded-lg border">
            {projects.map((project) => {
              const id = project.project_id || project._id
              return (
                <div
                  key={id || project.name}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium truncate">{project.name}</span>
                      {project.status && (
                        <Badge className={statusColor(project.status)}>
                          {project.status}
                        </Badge>
                      )}
                      {project.priority && (
                        <Badge variant="outline" className="font-normal">
                          {project.priority}
                        </Badge>
                      )}
                      {project.source === "niyantran" && (
                        <Badge variant="secondary" className="font-normal">
                          synced
                        </Badge>
                      )}
                    </div>
                    {project.description && (
                      <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
                        {project.description}
                      </p>
                    )}
                    {(project.start_date || project.end_date) && (
                      <p className="text-xs text-muted-foreground mt-1">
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
                        View in HackaVerse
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
