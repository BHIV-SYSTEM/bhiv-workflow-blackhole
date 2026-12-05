"use client"

import { useEffect, useMemo, useState } from "react"
import axios from "axios"
import { AlertTriangle, CheckCircle2, Loader2, Plus } from "lucide-react"
import { API_URL, getAuthToken } from "@/lib/api"
import {
  STANDARD_TASK_PRODUCTS,
  fetchAvailableTaskProducts,
  mergeAvailableProducts,
  normalizeProductCode,
} from "@/lib/taskProducts"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"

const CUSTOM_SENTINEL = "__CUSTOM_PRODUCT__"

export function ProductSelect({
  id,
  value = "BHIV",
  onChange,
  options,
  triggerClassName = "h-10 rounded-xl bg-background/70 border-border/70",
  contentClassName = "bg-popover text-popover-foreground border-border/70 rounded-xl max-h-64 overflow-y-auto",
  placeholder = "Select product context...",
  showContextStatus = false,
}) {
  const [fetchedOptions, setFetchedOptions] = useState(STANDARD_TASK_PRODUCTS)
  const [isAddingCustom, setIsAddingCustom] = useState(false)
  const [customDraft, setCustomDraft] = useState("")
  const [customError, setCustomError] = useState("")
  const [contextState, setContextState] = useState(null) // null | { loading, exists, message }

  const normalizedValue = normalizeProductCode(value) || "BHIV"

  // Auto-fetch registered products when parent didn't pass explicit options
  useEffect(() => {
    if (options && Array.isArray(options) && options.length > 0) return
    const token = getAuthToken()
    fetchAvailableTaskProducts({ apiUrl: API_URL, token }).then((items) => {
      if (Array.isArray(items) && items.length > 0) {
        setFetchedOptions(items)
      }
    })
  }, [options])

  // Ensure the active (or newly entered custom) value always appears in dropdown options
  const mergedOptions = useMemo(() => {
    const base = options && options.length > 0 ? options : fetchedOptions
    return mergeAvailableProducts([...base, { product_id: normalizedValue, name: normalizedValue }])
  }, [options, fetchedOptions, normalizedValue])

  // Optional live validation check against /knowledge/validate-context
  useEffect(() => {
    if (!showContextStatus || !normalizedValue) {
      setContextState(null)
      return
    }
    let cancelled = false
    setContextState({ loading: true, exists: null })
    const token = getAuthToken()
    axios
      .get(`${API_URL}/knowledge/validate-context`, {
        params: { productId: normalizedValue },
        headers: token ? { "x-auth-token": token, Authorization: `Bearer ${token}` } : {},
      })
      .then((res) => {
        if (cancelled) return
        const hasContext = Boolean(res.data?.hasContext || res.data?.status === "ACTIVE" || res.data?.valid)
        setContextState({ loading: false, exists: hasContext })
      })
      .catch(() => {
        if (!cancelled) setContextState({ loading: false, exists: false })
      })
    return () => {
      cancelled = true
    }
  }, [showContextStatus, normalizedValue])

  const handleSelectChange = (val) => {
    if (val === CUSTOM_SENTINEL) {
      setIsAddingCustom(true)
      setCustomDraft("")
      setCustomError("")
      return
    }
    setIsAddingCustom(false)
    setCustomError("")
    onChange?.(val)
  }

  const handleApplyCustom = () => {
    const code = normalizeProductCode(customDraft)
    if (code.length < 2) {
      setCustomError("Enter at least 2 characters (letters, numbers, - or _).")
      return
    }
    setFetchedOptions((prev) => mergeAvailableProducts([...prev, { product_id: code, name: code }]))
    onChange?.(code)
    setIsAddingCustom(false)
    setCustomDraft("")
    setCustomError("")
  }

  return (
    <div className="space-y-2">
      <Select value={normalizedValue} onValueChange={handleSelectChange}>
        <SelectTrigger id={id} className={triggerClassName}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className={contentClassName}>
          {mergedOptions.map((prod) => (
            <SelectItem key={prod.id} value={prod.id} className="text-xs sm:text-sm">
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-semibold text-primary">{prod.id}</span>
                {prod.name && prod.name !== prod.id && (
                  <span className="text-muted-foreground">— {prod.name}</span>
                )}
                {prod.name === prod.id && (
                  <span className="text-[11px] text-sky-500 font-medium">(Custom)</span>
                )}
              </div>
            </SelectItem>
          ))}
          <SelectItem
            value={CUSTOM_SENTINEL}
            className="text-xs sm:text-sm font-semibold text-emerald-600 dark:text-emerald-400 border-t border-border/50 mt-1 pt-2"
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              Add Custom Product...
            </span>
          </SelectItem>
        </SelectContent>
      </Select>

      {isAddingCustom && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.05] p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              value={customDraft}
              onChange={(e) => {
                setCustomDraft(e.target.value)
                if (customError) setCustomError("")
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  handleApplyCustom()
                } else if (e.key === "Escape") {
                  e.preventDefault()
                  setIsAddingCustom(false)
                }
              }}
              placeholder="e.g. SAMVAD, GURUKUL, SETU"
              className="h-8 text-xs font-mono uppercase bg-background border-border/70 rounded-lg"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleApplyCustom}
              className="h-8 px-3 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border border-emerald-500/70 rounded-lg hover:scale-100 shrink-0"
            >
              Use
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setIsAddingCustom(false)
                setCustomError("")
              }}
              className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground rounded-lg hover:scale-100 shrink-0"
            >
              Cancel
            </Button>
          </div>
          {customDraft.trim() && (
            <p className="text-[11px] text-muted-foreground">
              Saved ID preview:{" "}
              <span className="font-mono font-semibold text-foreground">
                {normalizeProductCode(customDraft) || "—"}
              </span>
            </p>
          )}
          {customError && <p className="text-[11px] text-rose-500 font-medium">{customError}</p>}
        </div>
      )}

      {showContextStatus && contextState && (
        <div className="text-[11px]">
          {contextState.loading ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Checking Knowledge Context for {normalizedValue}...
            </span>
          ) : contextState.exists ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              Knowledge Context is active for {normalizedValue}
            </span>
          ) : (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-500" />
              <span>
                No Knowledge Context registered for <strong>{normalizedValue}</strong> yet. You can still assign it here, and register its context in{" "}
                <strong>Knowledge Admin</strong> before Parikshak evaluation.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

