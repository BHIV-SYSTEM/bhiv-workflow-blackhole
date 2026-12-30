import { toast } from "react-toastify";

"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { useNavigate } from "react-router-dom"
import axios from "axios"
import { API_URL, getAuthToken } from "@/lib/api"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Textarea } from "../ui/textarea"
import { Badge } from "../ui/badge"
import { Github, Link2, FileText, RefreshCw, Sparkles, AlertTriangle, CheckCircle, Clock, Plus, ExternalLink, UploadCloud, X, Image as ImageIcon } from "lucide-react"
import { SimpleModeToggle } from "../simple-mode-toggle"
import { ToastContainer } from "react-toastify"
import "react-toastify/dist/ReactToastify.css"

export function TaskSubmissionDialog({ open, onOpenChange, onSubmit, existingSubmission, task, productId: propProductId }) {
  const navigate = useNavigate()

  const [formData, setFormData] = useState({
    githubLink: existingSubmission?.githubLink || "",
    notes: existingSubmission?.notes || "",
  })

  const [documentFile, setDocumentFile] = useState(null)
  const [documentPreviewUrl, setDocumentPreviewUrl] = useState(null)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const fileInputRef = useRef(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errors, setErrors] = useState({})

  // Context validation states (non-blocking warning)
  const [validatingContext, setValidatingContext] = useState(false)
  const [contextValidation, setContextValidation] = useState(null)
  const [contextWarningOpen, setContextWarningOpen] = useState(false)

  // Live GitHub repository access preflight state (non-blocking)
  const [checkingRepo, setCheckingRepo] = useState(false)
  const [repoPreflight, setRepoPreflight] = useState(null)
  const repoCheckIdRef = useRef(0)

  // Target product ID grounding
  const targetProductId = useMemo(() => {
    return (
      propProductId ||
      task?.product ||
      task?.productId ||
      existingSubmission?.task?.product ||
      existingSubmission?.task?.productId ||
      "BHIV"
    ).toString().trim().toUpperCase()
  }, [propProductId, task, existingSubmission])

  // Context validation fetcher
  const validateContext = useCallback(async () => {
    if (!open) return
    setValidatingContext(true)
    try {
      const token = getAuthToken()
      const headers = {}
      if (token) {
        headers["x-auth-token"] = token
        headers["Authorization"] = `Bearer ${token}`
      }
      const res = await axios.get(`${API_URL}/knowledge/validate-context`, {
        params: { productId: targetProductId },
        headers
      })
      setContextValidation(res.data)
    } catch (err) {
      console.warn("[CONTEXT_VALIDATION] Error querying status:", err?.response?.data || err.message)
      if (err.response?.data?.status) {
        setContextValidation(err.response.data)
      } else {
        // Fallback non-blocking warning if backend cannot verify
        setContextValidation({
          status: "MISSING",
          hasContext: false,
          canSubmit: true,
          allowed: true,
          contextWarning: true,
          case: "CASE_A",
          action: "ADD_CONTEXT",
          message: "Parikshak context has not been added for this product. The task evaluation will fail unless context is added."
        })
      }
    } finally {
      setValidatingContext(false)
    }
  }, [open, targetProductId])

  // Reset form data and query validation when dialog opens
  useEffect(() => {
    if (open) {
      setFormData({
        githubLink: existingSubmission?.githubLink || "",
        notes: existingSubmission?.notes || "",
      })
      setDocumentFile(null)
      setIsDraggingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
      setErrors({})
      validateContext()
    } else {
      setContextValidation(null)
    }
  }, [existingSubmission, open, validateContext])

  const handleChange = (e) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: "" }))
    }
  }

  // Manage image object URL lifecycle for photo previews
  useEffect(() => {
    if (!documentFile || !documentFile.type?.startsWith("image/")) {
      setDocumentPreviewUrl(null)
      return undefined
    }
    const url = URL.createObjectURL(documentFile)
    setDocumentPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [documentFile])

  const formatFileSize = (bytes) => {
    if (!bytes || bytes <= 0) return "0 KB"
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }

  const validateAndSetFile = (file) => {
    if (!file) return
    const validTypes = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/markdown",
      "text/x-markdown",
      "text/plain",
      "image/png",
      "image/jpeg",
    ]
    const validExt = /\.(pdf|md|markdown|txt|doc|docx|png|jpg|jpeg)$/i
    const extOk = validExt.test(file.name || "")
    const mimeOk =
      validTypes.includes(file.type) ||
      (!file.type && extOk) ||
      (file.type === "application/octet-stream" && extOk)
    if (!extOk || !mimeOk) {
      toast.error("Only PDF, Markdown (.md), TXT, DOC, DOCX, PNG, and JPEG files are allowed.")
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("File size must be less than 10MB.")
      return
    }
    setDocumentFile(file)
    if (errors.notes) {
      setErrors((prev) => ({ ...prev, notes: "" }))
    }
  }

  const handleFileChange = (e) => {
    const file = e.target.files?.[0]
    validateAndSetFile(file)
  }

  const handleFileDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDraggingFile(false)
    const file = e.dataTransfer?.files?.[0]
    validateAndSetFile(file)
  }

  const handleRemoveFile = () => {
    setDocumentFile(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }

  const wordCount = formData.notes.trim() ? formData.notes.trim().split(/\s+/).filter(Boolean).length : 0

  const validateForm = () => {
    const newErrors = {}
    if (formData.githubLink && !isValidGithubUrl(formData.githubLink)) {
      newErrors.githubLink = "Please enter a valid GitHub repository URL (e.g. https://github.com/org/repo)"
    }
    if (!formData.githubLink && !documentFile && wordCount < 50) {
      newErrors.notes = `Please enter a valid GitHub repository URL or write at least 50 words of implementation notes (current: ${wordCount} / 50 words).`
    }
    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const isValidGithubUrl = useCallback((string) => {
    try {
      const url = new URL((string || "").trim())
      const host = url.hostname.toLowerCase()
      return (host === "github.com" || host === "www.github.com") && url.pathname.split("/").filter(Boolean).length >= 2
    } catch {
      return false
    }
  }, [])

  const runRepoPreflightCheck = useCallback(async (repoUrl) => {
    const trimmed = (repoUrl || "").trim()
    if (!trimmed || !isValidGithubUrl(trimmed)) {
      setRepoPreflight(null)
      setCheckingRepo(false)
      return
    }
    const checkId = ++repoCheckIdRef.current
    setCheckingRepo(true)
    try {
      const token = getAuthToken()
      const headers = token ? { "x-auth-token": token, Authorization: `Bearer ${token}` } : {}
      const res = await axios.post(
        `${API_URL}/knowledge/preflight-check`,
        { repositoryUrl: trimmed },
        { headers, timeout: 12000 }
      )
      if (repoCheckIdRef.current === checkId) {
        setRepoPreflight(res.data)
      }
    } catch (err) {
      if (repoCheckIdRef.current === checkId) {
        setRepoPreflight({
          repo_accessible: false,
          error_code: "PREFLIGHT_UNAVAILABLE",
          error_message: err?.response?.data?.error || "Could not verify repository access. If this is a private repository, it might not be evaluated or accepted.",
          remediation_steps: [
            "Make the repository Public: GitHub repo → Settings → General → Danger Zone → Change repository visibility → Make public.",
            "Or push/host the repository inside an authorized organization (BHIV-SYSTEM or BHIV-Engineering-Exchange), where Parikshak already has access.",
            "After making the change, click Re-check Access below before submitting."
          ]
        })
      }
    } finally {
      if (repoCheckIdRef.current === checkId) {
        setCheckingRepo(false)
      }
    }
  }, [isValidGithubUrl])

  // Debounced live repository access check whenever githubLink changes in open modal
  useEffect(() => {
    if (!open) {
      setRepoPreflight(null)
      setCheckingRepo(false)
      return
    }
    const trimmed = (formData.githubLink || "").trim()
    if (!trimmed || !isValidGithubUrl(trimmed)) {
      repoCheckIdRef.current += 1
      setRepoPreflight(null)
      setCheckingRepo(false)
      return
    }
    const timer = setTimeout(() => {
      runRepoPreflightCheck(trimmed)
    }, 600)
    return () => clearTimeout(timer)
  }, [open, formData.githubLink, isValidGithubUrl, runRepoPreflightCheck])

  // Navigation redirect to Knowledge Admin with product and task details pre-selected
  const handleRedirectToKnowledge = (action = "add") => {
    if (onOpenChange) onOpenChange(false)
    const rawTask = task || existingSubmission?.task || {}
    const taskIdCode = (rawTask.task_id || rawTask._id || "").toString().trim()
    const taskTitle = (rawTask.title || "").toString().trim()
    const taskDescription = (rawTask.description || "").toString().trim()
    const taskScope = (rawTask.scope || "").toString().trim()
    const taskOutcome = (rawTask.expectedOutcome || "").toString().trim()
    const taskCriteria = Array.isArray(rawTask.acceptanceCriteria)
      ? rawTask.acceptanceCriteria.filter(Boolean).join("\n- ")
      : (rawTask.acceptanceCriteria || "").toString().trim()

    const params = new URLSearchParams({
      product: targetProductId,
      action,
    })
    if (taskIdCode) params.set("taskId", taskIdCode)
    if (taskTitle) params.set("taskTitle", taskTitle.slice(0, 120))

    const targetUrl = `/knowledge-admin?${params.toString()}`
    const prefillTaskContext = {
      productId: targetProductId,
      taskId: taskIdCode,
      taskTitle,
      description: taskDescription,
      scope: taskScope,
      expectedOutcome: taskOutcome,
      acceptanceCriteria: taskCriteria,
    }

    try {
      navigate(targetUrl, { state: { prefillTaskContext } })
    } catch {
      window.location.href = targetUrl
    }
  }

  // Pre-submission context validation (non-blocking: warns if context missing, never blocks)
  const hasContextWarning = Boolean(
    contextValidation &&
    (contextValidation.contextWarning ||
      contextValidation.hasContext === false ||
      contextValidation.status === "MISSING")
  )
  const isSubmitDisabled = isSubmitting

  const executeSubmit = async () => {
    try {
      const storedUser = localStorage.getItem("WorkflowUser")
      const userId = storedUser ? JSON.parse(storedUser).id : undefined
      const resolvedTaskMongoId =
        task?._id ||
        task?.id ||
        (typeof existingSubmission?.task === "object" ? existingSubmission?.task?._id : existingSubmission?.task) ||
        ""
      setIsSubmitting(true)
      const submissionData = new FormData()
      if (resolvedTaskMongoId) {
        submissionData.append("task", resolvedTaskMongoId)
        submissionData.append("taskId", resolvedTaskMongoId)
      }
      submissionData.append("githubLink", formData.githubLink)
      submissionData.append("notes", formData.notes)
      if (userId) {
        submissionData.append("userId", userId)
      }
      if (targetProductId) {
        submissionData.append("productId", targetProductId)
      }
      if (documentFile) {
        submissionData.append("document", documentFile)
      }

      await onSubmit(submissionData)
    } catch (error) {
      console.error("Error submitting task:", error)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSubmit = async (e) => {
    if (e) e.preventDefault()
    if (!validateForm()) {
      return
    }

    if (hasContextWarning) {
      setContextWarningOpen(true)
      return
    }

    await executeSubmit()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[650px] max-h-[90vh] overflow-hidden bg-white dark:bg-gray-950 border-2 border-gray-200 dark:border-gray-800 shadow-2xl rounded-3xl p-0">
        {/* Hidden title for accessibility */}
        <DialogTitle className="sr-only">Submit Task</DialogTitle>

        <div className="px-6 pt-6 pb-5 overflow-y-auto max-h-[calc(90vh-120px)] bg-white dark:bg-gray-950 scrollbar-thin scrollbar-thumb-primary/20 dark:scrollbar-thumb-primary/10 scrollbar-track-transparent hover:scrollbar-thumb-primary/30 dark:hover:scrollbar-thumb-primary/20">
          <form onSubmit={handleSubmit} className="grid gap-5">
            <div className="flex items-start gap-4">
              <div className="h-10 w-10 rounded-md bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center">
                <Github className="h-5 w-5 text-blue-600 dark:text-blue-300" />
              </div>
              <div className="flex-1">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                      {existingSubmission ? "Edit Submission" : "Submit Task"}
                    </h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
                      {existingSubmission ? "Update your submission details below." : "Provide your submission details below."}
                    </p>
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                      <span className="font-mono text-xs text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-2 py-0.5 rounded font-medium">
                        Task ID: {task?.task_id || task?._id || "N/A"}
                      </span>
                      <span className="font-semibold text-xs text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-300 dark:border-sky-800 px-2 py-0.5 rounded">
                        📦 Product: {targetProductId}
                      </span>
                    </div>
                  </div>
                  <div className="ml-4 flex-shrink-0">
                    <SimpleModeToggle />
                  </div>
                </div>
              </div>
            </div>

            {/* ========================================================================= */}
            {/* FEATURE 15: PRE-SUBMISSION CONTEXT VALIDATION BANNERS (Cases A, B, C, D)  */}
            {/* ========================================================================= */}

            {/* Validation Loading State */}
            {validatingContext && (
              <div className="p-3 bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800 rounded-2xl flex items-center gap-2.5">
                <RefreshCw className="h-4 w-4 text-gray-500 animate-spin flex-shrink-0" />
                <span className="text-xs text-gray-600 dark:text-gray-400 font-medium">
                  Validating product context for {targetProductId}...
                </span>
              </div>
            )}

            {/* Case A: Missing Context (Non-Blocking Warning) */}
            {!validatingContext && hasContextWarning && (
              <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-700/60 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                      Parikshak Context Missing ({targetProductId})
                    </p>
                    <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5 leading-relaxed">
                      Parikshak context has not been added for this product. The task evaluation will fail unless context is added. You can still submit this task.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleRedirectToKnowledge("add")}
                  className="self-end sm:self-auto flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white dark:bg-amber-500 dark:hover:bg-amber-600 font-semibold text-xs px-3.5 py-2 rounded-xl shadow-sm hover:scale-105 transition-all"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Context
                </Button>
              </div>
            )}

            {/* Case C: Active Context */}
            {!validatingContext && contextValidation && !hasContextWarning && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700/60 rounded-2xl flex items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-2.5">
                  <CheckCircle className="h-5 w-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                  <div>
                    <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      Product context is active.
                    </span>
                    <span className="text-xs text-emerald-700 dark:text-emerald-300 ml-1.5 font-mono">
                      ({targetProductId} • {contextValidation.version || contextValidation.context?.version || "v1.0"})
                    </span>
                  </div>
                </div>
                <Badge className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800 text-[10px] font-semibold">
                  Active
                </Badge>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="githubLink" className="flex items-center gap-1 text-gray-900 dark:text-white">
                  <Github className="h-4 w-4 text-gray-700 dark:text-gray-300" />
                  Repository Link
                </Label>
                {formData.githubLink && isValidGithubUrl(formData.githubLink) && (
                  <button
                    type="button"
                    onClick={() => runRepoPreflightCheck(formData.githubLink)}
                    disabled={checkingRepo}
                    className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${checkingRepo ? "animate-spin" : ""}`} />
                    {checkingRepo ? "Checking..." : "Re-check Access"}
                  </button>
                )}
              </div>
              <Input
                id="githubLink"
                name="githubLink"
                placeholder="https://github.com/username/repository or other repository URL"
                value={formData.githubLink}
                onChange={handleChange}
                className={`h-12 px-4 bg-gray-50 dark:bg-gray-900 border-2 border-gray-300 dark:border-gray-700 hover:border-primary/40 focus:border-primary focus-visible:ring-4 focus-visible:ring-primary/10 rounded-xl transition-all duration-300 text-base font-medium placeholder:text-gray-400 dark:placeholder:text-gray-500 text-gray-900 dark:text-gray-100 ${errors.githubLink ? "border-destructive" : ""}`}
              />
              {errors.githubLink && <p className="text-xs text-red-500">{errors.githubLink}</p>}

              {checkingRepo && (
                <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-500 shrink-0" />
                  <span>Verifying repository access for Parikshak...</span>
                </div>
              )}

              {!checkingRepo && repoPreflight?.repo_accessible && (
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700/60 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200 font-medium">
                    <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Repository verified &amp; accessible for Parikshak evaluation.</span>
                  </div>
                  {repoPreflight.auth_method && (
                    <Badge variant="outline" className="text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 shrink-0">
                      {repoPreflight.auth_method === "github_app"
                        ? "GitHub App"
                        : repoPreflight.auth_method === "pat"
                          ? "Evaluator Token"
                          : "Public Repo"}
                    </Badge>
                  )}
                </div>
              )}

              {!checkingRepo && repoPreflight && !repoPreflight.repo_accessible && (
                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-700/60 space-y-2.5 shadow-sm">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0 flex-1">
                      <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        Private or Inaccessible Repository ({repoPreflight.error_code || "PRIVATE_REPO"})
                      </p>
                      <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                        {repoPreflight.error_message || "This appears to be your private repository (or Parikshak cannot access it). Your submission might not be evaluated or accepted."}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/75 dark:bg-gray-900/75 border border-amber-200 dark:border-amber-800/60 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-200">
                      How to make it accessible before submitting:
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-xs text-gray-800 dark:text-gray-200 leading-relaxed">
                      {(repoPreflight.remediation_steps && repoPreflight.remediation_steps.length > 0
                        ? repoPreflight.remediation_steps
                        : [
                            "Make the repository Public: GitHub repo → Settings → General → Danger Zone → Change repository visibility → Make public.",
                            "Or push/host it under an authorized BHIV organization (BHIV-SYSTEM or BHIV-Engineering-Exchange), where Parikshak already has access.",
                            "After updating visibility or organization, click Re-check Access below."
                          ]
                      ).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => runRepoPreflightCheck(formData.githubLink)}
                      disabled={checkingRepo}
                      className="h-8 px-3 text-xs font-semibold rounded-lg border-amber-400/70 bg-amber-600 hover:bg-amber-700 text-white hover:text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                      Re-check Access
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="document" className="flex items-center gap-1.5 text-gray-900 dark:text-white">
                  <FileText className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Deliverable Document or Photo
                </Label>
                <span className="text-[11px] font-medium text-muted-foreground">
                  Max 10 MB
                </span>
              </div>

              <input
                ref={fileInputRef}
                id="document"
                type="file"
                accept=".pdf,.md,.markdown,.txt,.doc,.docx,.png,.jpg,.jpeg"
                onChange={handleFileChange}
                className="hidden"
              />

              <div className="space-y-2.5">
                {/* Show existing document when updating */}
                {existingSubmission?.documentLink && !documentFile && (
                  <div className="p-3 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 rounded-xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm text-sky-900 dark:text-sky-200 font-medium truncate">
                          {existingSubmission?.documentName || "Current file attached"}
                        </p>
                        <p className="text-[11px] text-sky-700 dark:text-sky-400">
                          Upload a new file below to replace it
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-[10px] bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30 shrink-0">
                      Existing
                    </Badge>
                  </div>
                )}

                {!documentFile ? (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        fileInputRef.current?.click()
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setIsDraggingFile(true)
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setIsDraggingFile(false)
                    }}
                    onDrop={handleFileDrop}
                    className={`group relative rounded-xl border-2 border-dashed p-4 sm:p-5 transition-all duration-200 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${
                      isDraggingFile
                        ? "border-emerald-500 bg-emerald-500/10 shadow-[0_0_24px_-6px_hsl(160_84%_45%/0.35)]"
                        : "border-gray-300 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-900/70 hover:border-emerald-500/60 hover:bg-emerald-500/[0.04]"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div className="flex items-center gap-3.5 text-center sm:text-left">
                        <div className="h-11 w-11 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                          <UploadCloud className="h-5 w-5" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                            {isDraggingFile ? "Drop your file here" : "Click to upload or drag & drop"}
                          </p>
                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1">
                            {[".pdf", ".md", ".docx", ".txt", ".png", ".jpg"].map((ext) => (
                              <span
                                key={ext}
                                className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded bg-gray-200/80 dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300/60 dark:border-gray-700/70"
                              >
                                {ext}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation()
                          fileInputRef.current?.click()
                        }}
                        className="shrink-0 h-9 px-4 rounded-lg border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500 hover:text-zinc-950 font-semibold transition-colors"
                      >
                        Browse File
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/[0.07] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {documentPreviewUrl ? (
                        <img
                          src={documentPreviewUrl}
                          alt={documentFile.name}
                          className="h-11 w-11 rounded-lg object-cover border border-emerald-500/30 shrink-0"
                        />
                      ) : (
                        <div className="h-11 w-11 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          {documentFile.type?.startsWith("image/") ? (
                            <ImageIcon className="h-5 w-5" />
                          ) : (
                            <FileText className="h-5 w-5" />
                          )}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                          {documentFile.name}
                        </p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-xs text-muted-foreground font-mono">
                            {formatFileSize(documentFile.size)}
                          </span>
                          <Badge
                            variant="outline"
                            className="text-[10px] py-0 px-1.5 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                          >
                            Ready
                          </Badge>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 px-2.5 text-xs rounded-lg border-border/70"
                      >
                        Replace
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={handleRemoveFile}
                        title="Remove selected file"
                        aria-label="Remove selected file"
                        className="h-8 w-8 rounded-lg text-rose-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="notes" className="text-gray-900 dark:text-white">Notes</Label>
                <span className={`text-xs font-mono font-semibold px-2 py-0.5 rounded transition-colors ${
                  wordCount >= 50 
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800" 
                    : "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                }`}>
                  {wordCount} / 50 words
                </span>
              </div>
              <Textarea
                id="notes"
                name="notes"
                placeholder="Describe your technical implementation, architecture, and completed features..."
                value={formData.notes}
                onChange={handleChange}
                rows={4}
                className={`min-h-[110px] px-4 py-3 bg-gray-50 dark:bg-gray-900 border-2 border-gray-300 dark:border-gray-700 hover:border-secondary/40 focus:border-secondary focus-visible:ring-4 focus-visible:ring-secondary/10 rounded-xl resize-none transition-all duration-300 text-base placeholder:text-gray-400 dark:placeholder:text-gray-500 text-gray-900 dark:text-gray-100 ${errors.notes ? "border-destructive" : ""}`}
              />
              {errors.notes && <p className="text-xs text-red-500 mt-1 font-medium">{errors.notes}</p>}
            </div>

          </form>
        </div>

        <DialogFooter className="px-6 py-4 border-t-2 border-gray-200 dark:border-gray-800 bg-gradient-to-t from-gray-50/50 dark:from-gray-900/50 to-transparent backdrop-blur-sm">
          <div className="flex items-center justify-between w-full">
            {!validatingContext && hasContextWarning && (
              <span className="text-xs text-amber-600 dark:text-amber-400 font-medium flex items-center gap-1.5 mr-auto">
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                Warning: Parikshak context missing for {targetProductId}
              </span>
            )}

            <div className="flex items-center gap-3 ml-auto">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="h-12 px-6 rounded-xl border-2 border-gray-300 dark:border-gray-700 hover:border-gray-400 dark:hover:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800 transition-all duration-300 font-semibold text-gray-900 dark:text-gray-100"
              >
                <svg className="h-4 w-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
                Cancel
              </Button>
              <Button
                type="submit"
                onClick={handleSubmit}
                disabled={isSubmitDisabled}
                className="h-12 px-8 rounded-xl gradient-primary text-primary-foreground hover:shadow-xl hover:shadow-primary/30 dark:hover:shadow-primary/20 transition-all duration-300 hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:shadow-none font-bold"
              >
                {isSubmitting ? (
                  <span className="flex items-center gap-2.5">
                    <div className="h-4 w-4 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin"></div>
                    {existingSubmission ? "Resubmitting..." : "Submitting..."}
                  </span>
                ) : (
                  <span className="flex items-center gap-2.5">
                    {existingSubmission ? (
                      <RefreshCw className="h-5 w-5" />
                    ) : (
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                      </svg>
                    )}
                    {existingSubmission ? "Update & Resubmit" : "Submit Task"}
                  </span>
                )}
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>

      {/* Non-blocking Parikshak Context Warning Pop-up */}
      <Dialog open={contextWarningOpen} onOpenChange={setContextWarningOpen}>
        <DialogContent className="sm:max-w-[480px] bg-white dark:bg-gray-950 border-2 border-amber-300 dark:border-amber-700 rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5" />
              Parikshak Context Missing ({targetProductId})
            </DialogTitle>
            <DialogDescription className="text-sm text-gray-700 dark:text-gray-300 pt-2">
              Parikshak context has not been added for <strong>{targetProductId}</strong>. The task evaluation will fail unless context is added. Do you want to proceed with submission anyway?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setContextWarningOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setContextWarningOpen(false)
                handleRedirectToKnowledge("add")
              }}
            >
              <Plus className="h-4 w-4 mr-1" />
              Add Context
            </Button>
            <Button
              type="button"
              onClick={async () => {
                setContextWarningOpen(false)
                await executeSubmit()
              }}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Proceed & Submit Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  )
}
